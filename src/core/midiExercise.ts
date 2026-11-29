import { MIDI_SPEED_MAX, MIDI_SPEED_MIN } from './midiSpeed';
import type {
  ClickEvent,
  Exercise,
  ExercisePassWindow,
  KeyBlock,
  NoteEvent,
} from './exercise';
import type { Key } from './key';
import { detectKey, keyConfidence, type KeyConfidence } from './keyDetect';
import type { MidiAsset, MidiNote, MidiTrack } from './midi';
import { buildQuantizedMidiBars, type MidiScoreBar } from './midiScore';

export interface MidiBarInfo {
  /** 小節編號（1 起算） */
  barNumber: number;
  /** 小節開始時間（秒） */
  start: number;
  /** 小節結束時間（秒） */
  end: number;
  /** 此小節第一拍的速度（BPM） */
  bpm: number;
  /** 此小節拍數 */
  beatsInBar: number;
  /** 拍號分子（例：4/4 為 4、2/4 為 2） */
  numerator?: number;
  /** 拍號分母（例：4/4 為 4、6/8 為 8） */
  denominator?: number;
  /** 此小節各拍的開始時間（秒） */
  beatTimes?: number[];
  /** 是否在第一小節或相較前一曉節改變拍號 */
  timeSigChanged?: boolean;
}

export interface MidiExerciseOptions {
  /** 要練習的音軌索引（對應 MidiTrack.index） */
  trackIndex: number;
  /** 起始小節（1 起算，含） */
  startBar: number;
  /** 結束小節（1 起算，含） */
  endBar: number;
  /** 移調半音數（-12..+12），預設 0 */
  transposeSemitones?: number;
  /** 變速百分比（25..200），預設 100 */
  speedPercent?: number;
  /** 未移調前的調性；未提供時自動以 detectKey 判斷 */
  originalKey?: Key;
  /** 跟唱或先聽再唱，預設 'follow' */
  mode?: 'follow' | 'listen-then-sing';
  /** 演唱重複遍數，預設 1 */
  repeats?: number;
  /** 是否在開頭加入 1 小節預備拍，預設 true */
  countIn?: boolean;
  /** 顯示與示範音高的半音平移量（如男聲高音譜 8va 為 +12），預設 0 */
  displayTranspose?: number;
}

export interface MidiExerciseResult {
  exercise: Exercise;
  /** 區間第一拍原始 BPM */
  baseBpm: number;
  /** 套用變速後的 BPM */
  effectiveBpm: number;
  /** 未移調前判斷或指定的調性 */
  originalKey: Key;
  /** 移調後的調性 */
  transposedKey: Key;
  /** 區間內擷取的單音旋律（未移調、未時間縮放） */
  melodyNotes: MidiNote[];
  /** 量化後的逐小節樂譜資料（時間相對於單遍起點，已套用移調、displayTranspose 與變速） */
  scoreBars: MidiScoreBar[];
  /** A–B 區間在原曲中的起點秒數 */
  regionStartOrigSec?: number;
  /** A–B 區間在原曲中的終點秒數 */
  regionEndOrigSec?: number;
}

const EPS = 1e-6;
const MIN_NOTE_DUR = 0.01;

/** 將複音音符序列依時間點取最高音，合併同一來源音符的連續切片為單音旋律 */
export function extractMelodyNotes(notes: readonly MidiNote[]): MidiNote[] {
  const valid = notes
    .map((n, idx) => ({ note: n, idx }))
    .filter(({ note }) => note.end > note.start + EPS);

  if (valid.length === 0) {
    return [];
  }

  // 收集所有音符起訖時間點作為掃描線邊界
  const boundarySet = new Set<number>();
  for (const { note } of valid) {
    boundarySet.add(note.start);
    boundarySet.add(note.end);
  }
  const boundaries = [...boundarySet].sort((a, b) => a - b);

  interface Slice {
    start: number;
    end: number;
    note: MidiNote;
    sourceIdx: number;
    startTick?: number;
    endTick?: number;
  }

  const slices: Slice[] = [];

  for (let i = 0; i < boundaries.length - 1; i++) {
    const segStart = boundaries[i]!;
    const segEnd = boundaries[i + 1]!;
    if (segEnd - segStart <= EPS) {
      continue;
    }
    const mid = (segStart + segEnd) * 0.5;

    let best: { note: MidiNote; idx: number } | null = null;
    for (const item of valid) {
      if (item.note.start <= mid && item.note.end >= mid) {
        if (
          !best ||
          item.note.midi > best.note.midi ||
          (item.note.midi === best.note.midi &&
            (item.note.velocity > best.note.velocity ||
              (item.note.velocity === best.note.velocity &&
                item.note.start < best.note.start)))
        ) {
          best = item;
        }
      }
    }

    if (best) {
      const prev = slices[slices.length - 1];
      // 只合併同一個原始音符（sourceIdx 相同）被短暫複音打斷的切片；不同 note-on 絕不合併
      if (
        prev &&
        prev.sourceIdx === best.idx &&
        Math.abs(prev.end - segStart) <= 1e-5
      ) {
        prev.end = segEnd;
        if (
          prev.endTick !== undefined &&
          best.note.endTick !== undefined &&
          best.note.startTick !== undefined
        ) {
          const origSpan = best.note.end - best.note.start;
          const fracEnd =
            origSpan > EPS
              ? (segEnd - best.note.start) / origSpan
              : 1;
          prev.endTick =
            best.note.startTick +
            (best.note.endTick - best.note.startTick) * Math.min(1, Math.max(0, fracEnd));
        }
      } else {
        let startTick: number | undefined;
        let endTick: number | undefined;
        if (
          best.note.startTick !== undefined &&
          best.note.endTick !== undefined
        ) {
          const origSpan = best.note.end - best.note.start;
          const tickSpan = best.note.endTick - best.note.startTick;
          if (origSpan > EPS) {
            const f0 = Math.min(1, Math.max(0, (segStart - best.note.start) / origSpan));
            const f1 = Math.min(1, Math.max(0, (segEnd - best.note.start) / origSpan));
            startTick = best.note.startTick + tickSpan * f0;
            endTick = best.note.startTick + tickSpan * f1;
          } else {
            startTick = best.note.startTick;
            endTick = best.note.endTick;
          }
        }
        slices.push({
          start: segStart,
          end: segEnd,
          note: best.note,
          sourceIdx: best.idx,
          ...(startTick !== undefined ? { startTick } : {}),
          ...(endTick !== undefined ? { endTick } : {}),
        });
      }
    }
  }

  return slices
    .filter((s) => s.end - s.start >= 1e-4)
    .map((s) => ({
      start: s.start,
      end: s.end,
      midi: s.note.midi,
      velocity: s.note.velocity,
      track: s.note.track,
      ...(s.startTick !== undefined ? { startTick: s.startTick } : {}),
      ...(s.endTick !== undefined ? { endTick: s.endTick } : {}),
    }));
}

/** 依 MidiAsset.beats 與拍號事件計算每小節起訖時間、拍數、拍點與速度 */
export function computeMidiBars(asset: MidiAsset): MidiBarInfo[] {
  const { beats, duration, timeSignatures } = asset;

  const findTimeSigAt = (time: number): { numerator: number; denominator: number } | null => {
    if (!timeSignatures || timeSignatures.length === 0) return null;
    let active = timeSignatures[0]!;
    for (const ts of timeSignatures) {
      if (ts.time <= time + 1e-3) {
        active = ts;
      } else {
        break;
      }
    }
    return { numerator: active.numerator, denominator: active.denominator };
  };

  if (beats.length === 0) {
    const ts = findTimeSigAt(0) ?? { numerator: 4, denominator: 4 };
    const defaultBeatSec = (60 / 120) * (4 / ts.denominator);
    const barDur = defaultBeatSec * ts.numerator;
    const totalBars = Math.max(1, Math.ceil(Math.max(duration, barDur) / barDur));
    const bars: MidiBarInfo[] = [];
    for (let i = 0; i < totalBars; i++) {
      const start = i * barDur;
      const beatTimes: number[] = [];
      for (let bi = 0; bi < ts.numerator; bi++) {
        beatTimes.push(start + bi * defaultBeatSec);
      }
      bars.push({
        barNumber: i + 1,
        start,
        end: (i + 1) * barDur,
        bpm: 120 * (ts.denominator / 4),
        beatsInBar: ts.numerator,
        numerator: ts.numerator,
        denominator: ts.denominator,
        beatTimes,
        timeSigChanged: i === 0,
      });
    }
    return bars;
  }

  const barStartIndices: number[] = [];
  for (let i = 0; i < beats.length; i++) {
    const [, beatInBar] = beats[i]!;
    if (i === 0 || beatInBar === 0) {
      barStartIndices.push(i);
    }
  }

  const bars: MidiBarInfo[] = [];
  let prevNum = -1;
  let prevDen = -1;

  for (let b = 0; b < barStartIndices.length; b++) {
    const idx = barStartIndices[b]!;
    const nextIdx =
      b + 1 < barStartIndices.length ? barStartIndices[b + 1]! : beats.length;
    const [startTime, , bpm] = beats[idx]!;
    const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 120;

    let endTime: number;
    if (b + 1 < barStartIndices.length) {
      endTime = beats[nextIdx]![0];
    } else {
      const [lastBeatTime, , lastBeatBpm] = beats[beats.length - 1]!;
      const lastBeatSec =
        60 / (Number.isFinite(lastBeatBpm) && lastBeatBpm > 0 ? lastBeatBpm : safeBpm);
      endTime = Math.max(duration, lastBeatTime + lastBeatSec);
    }

    const beatsInBar = Math.max(1, nextIdx - idx);
    const beatTimes = beats.slice(idx, nextIdx).map((bt) => bt[0]);
    const ts = findTimeSigAt(startTime);
    const numerator = ts ? ts.numerator : beatsInBar;
    const denominator = ts ? ts.denominator : 4;
    const timeSigChanged =
      b === 0 || numerator !== prevNum || denominator !== prevDen;
    prevNum = numerator;
    prevDen = denominator;

    bars.push({
      barNumber: b + 1,
      start: startTime,
      end: Math.max(startTime + 0.05, endTime),
      bpm: safeBpm,
      beatsInBar,
      numerator,
      denominator,
      beatTimes,
      timeSigChanged,
    });
  }

  return bars;
}

/** 找出指定音軌第一個有效音符所在的小節編號（1 起算）；無有效音符時回傳 null */
export function vocalStartBarForTrack(
  track: MidiTrack,
  bars: readonly MidiBarInfo[],
): number | null {
  const validNotes = track.notes.filter((n) => n.end > n.start + EPS);
  if (validNotes.length === 0 || bars.length === 0) {
    return null;
  }

  let firstStart = Infinity;
  for (const n of validNotes) {
    if (n.start < firstStart) firstStart = n.start;
  }

  const firstBar =
    bars.find((b) => firstStart < b.end - 1e-4) ?? bars[0]!;
  return Math.max(1, Math.min(bars.length, firstBar.barNumber));
}

/** 計算指定音軌的預設練習小節區間（預設第 1 小節到最後一小節，整首含前奏） */
export function defaultBarRangeForTrack(
  _track: MidiTrack,
  bars: readonly MidiBarInfo[],
): { startBar: number; endBar: number; skippedIntroBars: number } {
  const maxBar = Math.max(1, bars.length);
  return { startBar: 1, endBar: maxBar, skippedIntroBars: 0 };
}

/** 切出 A–B 小節區間內的單音旋律音符，並將時間歸零（未縮放速度） */
export function sliceMelodyByBars(
  track: MidiTrack,
  bars: readonly MidiBarInfo[],
  startBar: number,
  endBar: number,
): {
  notes: MidiNote[];
  regionStart: number;
  regionEnd: number;
  regionDur: number;
  baseBpm: number;
  beatsInBar: number;
} {
  const melody = extractMelodyNotes(track.notes);
  if (bars.length === 0) {
    return {
      notes: [],
      regionStart: 0,
      regionEnd: 0,
      regionDur: 0,
      baseBpm: 120,
      beatsInBar: 4,
    };
  }

  const sBar = Math.max(1, Math.min(bars.length, Math.round(startBar)));
  const eBar = Math.max(sBar, Math.min(bars.length, Math.round(endBar)));
  const firstBar = bars[sBar - 1]!;
  const lastBar = bars[eBar - 1]!;
  const regionStart = firstBar.start;
  const regionEnd = lastBar.end;
  const regionDur = Math.max(0.05, regionEnd - regionStart);

  const sliced: MidiNote[] = [];
  for (const n of melody) {
    if (n.start >= regionStart - 1e-4 && n.start < regionEnd - 1e-4) {
      const clampedStart = Math.max(regionStart, n.start);
      const clampedEnd = Math.min(regionEnd, n.end);
      if (clampedEnd > clampedStart + 1e-4) {
        sliced.push({
          start: clampedStart - regionStart,
          end: clampedEnd - regionStart,
          midi: n.midi,
          velocity: n.velocity,
          track: n.track,
          ...(n.startTick !== undefined ? { startTick: n.startTick } : {}),
          ...(n.endTick !== undefined ? { endTick: n.endTick } : {}),
        });
      }
    }
  }

  return {
    notes: sliced,
    regionStart,
    regionEnd,
    regionDur,
    baseBpm: firstBar.bpm,
    beatsInBar: firstBar.beatsInBar,
  };
}

/** 計算移調後的新調性 */
export function transposeKey(key: Key, semitones: number): Key {
  const shift = Math.round(semitones);
  const tonicPc = (((key.tonicPc + shift) % 12) + 12) % 12;
  return { tonicPc, mode: key.mode };
}

/**
 * 依目前音域 [low, high] 計算最適合的半音移調量（-12..+12）：
 * - 優先選擇使所有音符落入音域（超出量最少）的移調量
 * - 相同超出量下，選擇旋律中心最貼近音域中心的移調量
 * - 仍平手時選絕對值較小者
 */
export function autoTransposeForRange(
  notes: readonly { midi: number }[],
  low: number,
  high: number,
): number {
  if (notes.length === 0) {
    return 0;
  }

  let minMidi = Infinity;
  let maxMidi = -Infinity;
  for (const n of notes) {
    if (n.midi < minMidi) minMidi = n.midi;
    if (n.midi > maxMidi) maxMidi = n.midi;
  }

  const melodyMid = (minMidi + maxMidi) * 0.5;
  const rangeMid = (low + high) * 0.5;

  let bestShift = 0;
  let bestOverflow = Infinity;
  let bestCenterDist = Infinity;

  for (let shift = -12; shift <= 12; shift++) {
    let overflow = 0;
    for (const n of notes) {
      const m = n.midi + shift;
      if (m < low) overflow += low - m;
      else if (m > high) overflow += m - high;
    }
    const centerDist = Math.abs(melodyMid + shift - rangeMid);

    if (
      overflow < bestOverflow ||
      (overflow === bestOverflow &&
        (centerDist < bestCenterDist - 1e-6 ||
          (Math.abs(centerDist - bestCenterDist) <= 1e-6 &&
            Math.abs(shift) < Math.abs(bestShift))))
    ) {
      bestShift = shift;
      bestOverflow = overflow;
      bestCenterDist = centerDist;
    }
  }

  return bestShift;
}

/** 偵測區間旋律的調性與信心度，若無音符則預設 C 大調（低信心） */
export function detectMelodyKey(
  notes: readonly { start: number; end: number; midi: number }[],
): { key: Key; confidence: KeyConfidence } {
  const ranked = detectKey(notes);
  if (ranked.length === 0) {
    return { key: { tonicPc: 0, mode: 'major' }, confidence: 'low' };
  }
  return {
    key: ranked[0]!.key,
    confidence: keyConfidence(ranked),
  };
}

/** 依旋律平均音高與主音 pitch class 決定最自然的參考主音 MIDI */
function resolveTonicMidi(
  notes: readonly { midi: number }[],
  tonicPc: number,
): number {
  const pc = ((tonicPc % 12) + 12) % 12;
  if (notes.length === 0) {
    return 60 + pc;
  }
  let sum = 0;
  for (const n of notes) {
    sum += n.midi;
  }
  const avg = sum / notes.length;
  const octave = Math.round((avg - pc) / 12) - 1;
  return Math.max(24, Math.min(96, (octave + 1) * 12 + pc));
}

/** 弱起小節分析結果（原速秒數） */
export interface PickupBarInfo {
  /** 第 1 小節開始秒數（通常為 0） */
  pickupStart: number;
  /** 第 2 小節開始秒數（歌曲第一個重拍） */
  downbeatSec: number;
  /** 第 2 小節每拍秒數（原速） */
  beatSec: number;
  /** 第 2 小節的拍號拍數（預備拍拍數） */
  countInBeats: number;
  /** 弱起小節內的歌曲真實拍點（原速、由小到大，皆為弱拍） */
  realBeatTimes: number[];
  /** 第一個歌曲真實拍點（若弱起小節內無拍點則為 downbeatSec） */
  firstRealBeat: number;
}

/** 預備拍計算結果 */
export interface MidiCountInResult {
  /** A–B 區間在播放時間軸上的起始秒數 */
  offset: number;
  /** 預備拍敲擊事件（播放時間軸） */
  clicks: ClickEvent[];
}

/**
 * 判斷 A–B 區間是否從整首第 1 小節的弱起小節開始，並回傳真實拍點資訊。
 * 僅當 startBar === 1、至少有 2 小節、且第 1 小節拍數少於第 2 小節或每拍秒數與第 2 小節差超過 1% 時成立。
 */
export function resolvePickupBarInfo(
  bars: readonly MidiBarInfo[],
  startBar: number,
): PickupBarInfo | null {
  if (bars.length < 2) {
    return null;
  }
  const sBar = Math.max(1, Math.min(bars.length, Math.round(startBar)));
  if (sBar !== 1) {
    return null;
  }

  const bar1 = bars[0]!;
  const bar2 = bars[1]!;
  const beatSec =
    Number.isFinite(bar2.bpm) && bar2.bpm > 0
      ? 60 / bar2.bpm
      : (bar2.end - bar2.start) / Math.max(1, bar2.beatsInBar);
  if (!(beatSec > 0)) {
    return null;
  }

  // 僅當第 1 小節拍數少於第 2 小節時視為弱起小節，避免將正常的第 1→2 小節中途變速（如 4/4 120→90 BPM）誤判為弱起
  const isPickup = bar1.beatsInBar < bar2.beatsInBar;
  if (!isPickup) {
    return null;
  }

  const S = bar1.start;
  const D = bar2.start;
  const realBeatTimes: number[] = [];
  for (let k = 1; ; k++) {
    const t = D - k * beatSec;
    if (t < S - 0.001) {
      break;
    }
    realBeatTimes.push(Math.max(S, t));
  }
  realBeatTimes.reverse();

  const firstRealBeat = realBeatTimes.length > 0 ? realBeatTimes[0]! : D;
  const countInBeats = Math.max(1, bar2.numerator ?? bar2.beatsInBar);

  return {
    pickupStart: S,
    downbeatSec: D,
    beatSec,
    countInBeats,
    realBeatTimes,
    firstRealBeat,
  };
}

/**
 * 共用的 MIDI 預備拍與區間起始偏移計算。
 * 供練唱排程（buildMidiExercise）、混音層（buildMidiMixLayers）與畫面進度換算共同使用。
 */
export function computeMidiCountIn(
  bars: readonly MidiBarInfo[],
  startBar: number,
  speedFactor: number,
  countIn: boolean,
): MidiCountInResult {
  if (bars.length === 0 || !countIn) {
    return { offset: 0, clicks: [] };
  }

  const safeSpeed = speedFactor > 0 ? speedFactor : 1;
  const pickup = resolvePickupBarInfo(bars, startBar);
  if (pickup !== null) {
    const beatSecScaled = pickup.beatSec / safeSpeed;
    const clicks: ClickEvent[] = [];
    for (let i = 0; i < pickup.countInBeats; i++) {
      clicks.push({ t: i * beatSecScaled, accent: i === 0 });
    }
    const offset =
      pickup.countInBeats * beatSecScaled -
      (pickup.firstRealBeat - pickup.pickupStart) / safeSpeed;
    return { offset, clicks };
  }

  const sBar = Math.max(1, Math.min(bars.length, Math.round(startBar)));
  const firstBar = bars[sBar - 1]!;
  const beatSecScaled = 60 / (firstBar.bpm * safeSpeed);
  const clicks: ClickEvent[] = [];
  for (let i = 0; i < firstBar.beatsInBar; i++) {
    clicks.push({ t: i * beatSecScaled, accent: i === 0 });
  }
  return {
    offset: firstBar.beatsInBar * beatSecScaled,
    clicks,
  };
}

/** 將 MidiAsset 與練習選項轉換為現有 PracticePage／AudioEngine 使用的 Exercise */
export function buildMidiExercise(
  asset: MidiAsset,
  opts: MidiExerciseOptions,
): MidiExerciseResult {
  const track =
    asset.tracks.find((t) => t.index === opts.trackIndex) ?? asset.tracks[0];
  if (!track) {
    throw new Error('MIDI 沒有可用的音軌');
  }

  const bars = computeMidiBars(asset);
  const sliced = sliceMelodyByBars(
    track,
    bars,
    opts.startBar,
    opts.endBar,
  );

  const transposeSemitones = Math.max(
    -12,
    Math.min(12, Math.round(opts.transposeSemitones ?? 0)),
  );
  const speedPercent = Math.max(
    MIDI_SPEED_MIN,
    Math.min(MIDI_SPEED_MAX, sanitizeSpeedValue(opts.speedPercent)),
  );
  const speedFactor = speedPercent / 100;
  const displayTranspose = Math.round(opts.displayTranspose ?? 0);
  const repeats = Math.max(1, Math.round(opts.repeats ?? 1));
  const mode = opts.mode ?? 'follow';
  const countIn = opts.countIn ?? true;

  const detected = detectMelodyKey(sliced.notes);
  const originalKey = opts.originalKey ?? detected.key;
  const transposedKey = transposeKey(originalKey, transposeSemitones);

  const baseBpm = sliced.baseBpm;
  const effectiveBpm = Math.round(baseBpm * speedFactor * 10) / 10;

  const { offset: countInOffset, clicks } = computeMidiCountIn(
    bars,
    opts.startBar,
    speedFactor,
    countIn,
  );
  const pickup = resolvePickupBarInfo(bars, opts.startBar);
  let tCursor = countInOffset;

  const passDur = sliced.regionDur / speedFactor;
  const notes: NoteEvent[] = [];
  const metroClicks: ClickEvent[] = [];
  const keyStart = tCursor;
  const notesStart = tCursor;

  const sBar = bars.length > 0 ? Math.max(1, Math.min(bars.length, Math.round(opts.startBar))) : 1;
  const eBar = bars.length > 0 ? Math.max(sBar, Math.min(bars.length, Math.round(opts.endBar))) : 0;
  const regionBars = bars.length > 0 ? bars.slice(sBar - 1, eBar) : [];

  const shiftedNotes = sliced.notes.map((n) => ({
    ...n,
    midi: n.midi + transposeSemitones + displayTranspose,
  }));

  const passWindows: ExercisePassWindow[] = [];
  const emitPass = (pass: number, phase: 'listen' | 'sing') => {
    const passStart = tCursor;
    for (const bar of regionBars) {
      const isPickupBar = pickup !== null && bar.barNumber === 1;
      const beatTimes = isPickupBar ? pickup.realBeatTimes : (bar.beatTimes ?? []);
      for (let bi = 0; bi < beatTimes.length; bi++) {
        const beatTime = beatTimes[bi]!;
        metroClicks.push({
          t: passStart + (beatTime - sliced.regionStart) / speedFactor,
          accent: isPickupBar ? false : bi === 0,
        });
      }
    }
    for (const n of shiftedNotes) {
      const dur = Math.max(MIN_NOTE_DUR, (n.end - n.start) / speedFactor);
      notes.push({
        start: passStart + n.start / speedFactor,
        dur,
        midi: n.midi,
        keyIndex: 0,
        pass,
        phase,
        ...(mode === 'follow' ? { alwaysPlay: true } : {}),
      });
    }
    tCursor += passDur;
    passWindows.push({
      keyIndex: 0,
      pass,
      phase,
      start: passStart,
      end: Math.max(tCursor, passStart + 0.01),
    });
  };

  if (mode === 'listen-then-sing') {
    emitPass(0, 'listen');
  }
  for (let p = 0; p < repeats; p++) {
    emitPass(p, 'sing');
  }

  const tonicMidi = resolveTonicMidi(shiftedNotes, transposedKey.tonicPc);
  const keys: KeyBlock[] = [
    {
      index: 0,
      tonicMidi,
      key: transposedKey,
      start: keyStart,
      notesStart,
      end: tCursor,
    },
  ];

  const scoreBars = buildQuantizedMidiBars(asset, track, bars, {
    startBar: opts.startBar,
    endBar: opts.endBar,
    transposeSemitones,
    displayTranspose,
    speedPercent,
  });

  return {
    exercise: {
      keys,
      notes,
      chords: [],
      clicks,
      metroClicks,
      total: tCursor,
      passWindows,
    },
    baseBpm,
    effectiveBpm,
    originalKey,
    transposedKey,
    melodyNotes: sliced.notes,
    scoreBars,
    regionStartOrigSec: sliced.regionStart,
    regionEndOrigSec: sliced.regionEnd,
  };
}

/** 速度百分比允許小數（MIDI 以 BPM 0.1 精度調整），非有限值回傳 100 */
function sanitizeSpeedValue(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 100;
}
