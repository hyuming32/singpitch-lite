import { chordName, chordPitchClasses, parseRoman } from './chords';
import type { Key, KeyMode } from './key';
import { meterInfo, parseJianpu, type PatternDef, type PatternMeter } from './patterns';

export type CadenceMode = 'off' | 'direct' | 'leading' | 'single';

export interface ExerciseOptions {
  startTonic: number;
  low: number;
  high: number;
  bpm: number;
  /** 每個簡譜拍的實際拍數，預設 1 */
  noteBeats?: number;
  /** 每個調唱幾遍，預設 1 */
  repeats?: number;
  articulation?: 'legato' | 'staccato';
  transpose?: 'fixed' | 'up' | 'up-down';
  /** 換調前提示和弦模式：'off' / false 關閉；'direct' 直接升；'leading' / 'double' / true 為 5/7 導音；'single' 為 1 拍 I 級單和弦快切（不斷拍） */
  cadence?: boolean | CadenceMode;
  /** 預備拍數（只在最前面），預設 4 */
  countInBeats?: number;
  /** 每個調之間休息拍數，預設 1 */
  restBeats?: number;
  mode?: 'follow' | 'listen-then-sing' | 'shadow';
  /** 影子練習空拍長度倍率（示範音長度 × 倍率），預設 1 */
  shadowGapMultiplier?: 1 | 2;
  keyMode?: KeyMode;
  /** 自訂主音 MIDI 清單；非空時忽略 transpose，依此清單順序建立 KeyBlock */
  tonicList?: number[];
  /** 顯示與示範音高的半音平移量（不影響音域檢查與換調範圍），預設 0 */
  displayTranspose?: number;
  /**
   * 樂句化節奏（App 一律開啟）：
   * - 依圖案拍號排小節，每遍都從強拍開始，節拍器重音落在每小節第一拍
   * - 樂句最後一個音延長到小節尾前一拍，留一拍換氣，再接下一遍
   * - 換調提示和弦與休息補滿整小節，新調第一個音一定在強拍（有弱起則在弱起位置）
   * - 「v」換氣記號：前一個音唱短一點
   * 預設 false（保留舊版一音一拍的時間表，供舊測試與相容）
   */
  phrasing?: boolean;
}

export interface KeyBlock {
  index: number;
  tonicMidi: number;
  key: Key;
  start: number;
  /** 該調第 1 遍音符／示範段開始時間（已跳過終止式提示和弦區段） */
  notesStart: number;
  end: number;
}

/** 取得無限循環（∞）在單調結束後應跳回的秒數（跳過 cadence 區段） */
export function infLoopSeekTarget(keyBlock: Pick<KeyBlock, 'start' | 'notesStart'>): number {
  return keyBlock.notesStart;
}

export interface NoteEvent {
  start: number;
  dur: number;
  midi: number;
  /** 滑音終點 MIDI 音高 */
  endMidi?: number;
  keyIndex: number;
  /** 第幾遍（0 起） */
  pass: number;
  phase: 'listen' | 'sing';
  /** 影子模式空拍標記：true 表示此音符區間不發聲，僅供跟唱判斷與畫面顯示 */
  silent?: boolean;
  /** 是否強制由鋼琴彈出（MIDI 跟唱模式不受 pianoDuringSing=false 影響） */
  alwaysPlay?: boolean;
  /** 譜面時值（以四分音符為 1；只有樂句化音階練習提供，用來畫 8 分音符旗與簡譜減時線） */
  beats?: number;
  /** 此音後有換氣記號（譜上畫 ’） */
  breathAfter?: boolean;
}

/** 樂句化音階練習的休止符（只供譜面顯示，已依小節拆成標準時值） */
export interface RestEvent {
  start: number;
  dur: number;
  /** 譜面時值（四分音符＝1） */
  beats: number;
  keyIndex: number;
  pass: number;
}

/**
 * 把一段休止拆成標準休止符（全、二分、四分、8 分、16 分），不跨小節、二分休止只放在小節前後半。
 * posQ：在小節內的位置（四分音符），durQ：長度。回傳 [小節內位置, 長度] 陣列。
 */
export function splitRestByBar(
  posQ: number,
  durQ: number,
  barQ: number,
): Array<[number, number]> {
  const EPS = 1e-6;
  const out: Array<[number, number]> = [];
  let p = ((posQ % barQ) + barQ) % barQ;
  let left = durQ;
  let guard = 0;
  while (left > EPS && guard++ < 64) {
    const toBarEnd = barQ - p;
    if (p < EPS && left >= barQ - EPS) {
      out.push([p, barQ]);
      left -= barQ;
      continue;
    }
    const sizes = [2, 1, 0.5, 0.25];
    let piece = 0;
    for (const size of sizes) {
      const aligned = Math.abs(p / size - Math.round(p / size)) < EPS;
      if (size <= left + EPS && size <= toBarEnd + EPS && aligned) {
        if (size === 2 && barQ !== 4) {
          continue;
        }
        piece = size;
        break;
      }
    }
    if (piece === 0) {
      piece = Math.min(left, toBarEnd);
    }
    out.push([p, piece]);
    left -= piece;
    p += piece;
    if (p >= barQ - EPS) {
      p = 0;
    }
  }
  return out;
}

export interface ChordEvent {
  start: number;
  dur: number;
  roman: string;
  name: string;
  pcs: number[];
  /** 由低到高的實際 MIDI 音高（direct／leading 引導和弦使用） */
  midis?: number[];
  role: 'pad' | 'cadence';
  keyIndex: number;
}

export interface ClickEvent {
  t: number;
  accent: boolean;
}

export interface ExercisePassWindow {
  keyIndex: number;
  pass: number;
  phase: 'listen' | 'sing';
  isShadow?: boolean;
  start: number;
  end: number;
}

export interface Exercise {
  keys: KeyBlock[];
  notes: NoteEvent[];
  chords: ChordEvent[];
  clicks: ClickEvent[];
  /** 明確指定的全程節拍器拍點（含弱起／變速 MIDI 曲目；未提供時由 schedule 依單一 BPM 推算） */
  metroClicks?: ClickEvent[];
  /** 總時長（秒） */
  total: number;
  /** 明確指定的各遍時間視窗（供區間開頭含休止的 MIDI 練唱使用；未提供時由音符自動推算） */
  passWindows?: ExercisePassWindow[];
  /** 樂句化音階練習的小節線時間（每小節第一拍，含 0 與結尾） */
  barTimes?: number[];
  /** 樂句化音階練習的休止符（照原譜顯示） */
  rests?: RestEvent[];
  /** 樂句化音階練習的一拍秒數（6/8 為附點四分音符；用來把 8 分音符依拍連符槓） */
  beatSec?: number;
}

/** 將舊版或布林 cadence 設定正規化為 CadenceMode */
function resolveCadenceMode(cadence: unknown): CadenceMode {
  if (cadence === true || cadence === 'leading' || cadence === 'double') {
    return 'leading';
  }
  if (cadence === 'direct' || cadence === 'single' || cadence === 'off') {
    return cadence;
  }
  return 'off';
}

/** 計算主和弦三音 MIDI 排列（大調 1-3-5；小調 1-♭3-5） */
function tonicTriadMidis(rootMidi: number, mode: KeyMode): number[] {
  return mode === 'minor'
    ? [rootMidi, rootMidi + 3, rootMidi + 7]
    : [rootMidi, rootMidi + 4, rootMidi + 7];
}

/** 計算導音和弦 V/7 三音 MIDI 排列（低音 7、2、5） */
function leadingChordMidis(rootMidi: number): number[] {
  return [rootMidi - 1, rootMidi + 2, rootMidi + 7];
}

/** 依簡譜圖案與練習設定建立完整練習時間表 */
export function buildExercise(
  pattern: PatternDef | { jianpu: string; chords: string },
  opts: ExerciseOptions,
): Exercise {
  const {
    startTonic,
    low,
    high,
    bpm,
    noteBeats = 1,
    repeats = 1,
    articulation = 'legato',
    transpose = 'fixed',
    cadence = false,
    countInBeats = 4,
    restBeats = 1,
    mode = 'follow',
    shadowGapMultiplier: rawShadowMult,
  } = opts;
  const shadowGapMultiplier: 1 | 2 = rawShadowMult === 2 ? 2 : 1;

  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 300) {
    throw new Error('速度（BPM）必須介於 30 至 300 之間');
  }

  const parsed = parseJianpu(pattern.jianpu);
  const semitones = parsed.events
    .map((e) => e.semitone)
    .filter((s): s is number => s !== null);
  const minSemi = semitones.length > 0 ? Math.min(...semitones) : 0;
  const maxSemi = semitones.length > 0 ? Math.max(...semitones) : 0;

  const hasTonicList = Array.isArray(opts.tonicList) && opts.tonicList.length > 0;
  if (!hasTonicList) {
    if (startTonic + minSemi < low || startTonic + maxSemi > high) {
      throw new Error('此練習超出音域；請降低起始音，或擴大音域');
    }
  } else {
    for (const t of opts.tonicList!) {
      if (t + minSemi < low || t + maxSemi > high) {
        throw new Error('此練習超出音域；請降低起始音，或擴大音域');
      }
    }
  }

  const chordRomans = pattern.chords
    .trim()
    .split(/[\s\u3000]+/)
    .filter(Boolean);
  const firstRoman = chordRomans[0];
  const resolvedKeyMode: KeyMode =
    opts.keyMode ??
    (firstRoman && parseRoman(firstRoman).isMinor ? 'minor' : 'major');

  // 計算換調主音序列
  const tonicMidis: number[] = [];
  if (hasTonicList) {
    tonicMidis.push(...opts.tonicList!);
  } else if (transpose === 'fixed') {
    tonicMidis.push(startTonic);
  } else {
    for (let t = startTonic; t + maxSemi <= high; t += 1) {
      tonicMidis.push(t);
    }
    if (transpose === 'up-down' && tonicMidis.length > 1) {
      const down = tonicMidis.slice(0, -1).reverse();
      tonicMidis.push(...down);
    }
  }

  const phrasing = opts.phrasing === true;
  const patternMeter: PatternMeter | undefined =
    'meter' in pattern ? (pattern as PatternDef).meter : undefined;
  const meter = meterInfo(patternMeter);
  /** 一個「感覺拍」（BPM 計的拍、節拍器一下）有幾個四分音符；6/8 為 1.5 */
  const clickQ = phrasing ? meter.clickQ : 1;
  /** 一小節幾個四分音符 */
  const barQ = phrasing ? meter.barQ : 4;
  const clicksPerBar = Math.max(1, Math.round(barQ / clickQ));
  const beatSec = 60 / bpm;
  /** 四分音符秒數（圖案時值以四分音符為單位） */
  const qSec = beatSec / clickQ;
  const rawPickup =
    'pickup' in pattern ? Number((pattern as PatternDef).pickup ?? 0) : 0;
  const pickupQ =
    phrasing && Number.isFinite(rawPickup) && rawPickup > 0
      ? rawPickup * noteBeats
      : 0;
  const restBeatsEff = opts.restBeats ?? (phrasing ? 0 : restBeats);

  const keys: KeyBlock[] = [];
  const notes: NoteEvent[] = [];
  const rests: RestEvent[] = [];
  const chords: ChordEvent[] = [];
  const clicks: ClickEvent[] = [];

  let tCursor = 0;

  const cadenceModeEarly = resolveCadenceMode(cadence);
  /** 樂句化且有提示和弦：和弦那一小節就當預備拍（節拍器照樣滴答答答），不另外多等一小節 */
  const cadenceIsCountIn = phrasing && cadenceModeEarly !== 'off';
  // 預備拍（樂句化：一整小節；一小節不到 3 下時數兩小節）
  const countInClicks = phrasing
    ? countInBeats > 0 && !cadenceIsCountIn
      ? clicksPerBar * (clicksPerBar < 3 ? 2 : 1)
      : 0
    : countInBeats;
  for (let i = 0; i < countInClicks; i++) {
    clicks.push({
      t: tCursor + i * beatSec,
      accent: phrasing ? i % clicksPerBar === 0 : i === 0,
    });
  }
  tCursor += countInClicks * beatSec;
  let metroFromIndex = countInClicks;

  const isStaccato = articulation === 'staccato' || parsed.staccato;

  // 一遍的時間槽（以四分音符為單位）
  interface Slot {
    offQ: number;
    durQ: number;
    semitone: number;
    endSemitone?: number;
    breath: boolean;
    kind: 'note' | 'demo' | 'gap';
  }
  const slots: Slot[] = [];
  const restSpans: Array<{ offQ: number; durQ: number }> = [];
  let passQ = 0;
  let lastIsNote = false;
  for (let ei = 0; ei < parsed.events.length; ei++) {
    const ev = parsed.events[ei]!;
    const durQ = ev.beats * noteBeats;
    if (ev.semitone === null) {
      const prevRest = restSpans[restSpans.length - 1];
      if (prevRest && Math.abs(prevRest.offQ + prevRest.durQ - passQ) < 1e-6) {
        prevRest.durQ += durQ;
      } else {
        restSpans.push({ offQ: passQ, durQ });
      }
      passQ += durQ;
      lastIsNote = false;
      continue;
    }
    const nextEv = ev.glideToNext ? parsed.events[ei + 1] : undefined;
    const endSemitone =
      nextEv && nextEv.semitone !== null ? nextEv.semitone : undefined;
    const base = {
      semitone: ev.semitone,
      ...(endSemitone !== undefined ? { endSemitone } : {}),
    };
    if (mode === 'shadow') {
      slots.push({ ...base, offQ: passQ, durQ, breath: false, kind: 'demo' });
      passQ += durQ;
      const gapQ = durQ * shadowGapMultiplier;
      slots.push({ ...base, offQ: passQ, durQ: gapQ, breath: false, kind: 'gap' });
      passQ += gapQ;
    } else {
      slots.push({
        ...base,
        offQ: passQ,
        durQ,
        breath: ev.breathAfter === true,
        kind: 'note',
      });
      passQ += durQ;
    }
    lastIsNote = true;
  }

  if (phrasing) {
    const EPS = 1e-6;
    let lenQ = Math.max(barQ, Math.ceil(passQ / barQ - EPS) * barQ);
    const lastSlot = slots[slots.length - 1];
    if (
      mode !== 'shadow' &&
      !isStaccato &&
      lastIsNote &&
      lastSlot &&
      lastSlot.kind === 'note'
    ) {
      // 樂句收尾：最後一個音延長到小節尾前一拍，留一拍換氣
      if (lenQ - passQ < clickQ - EPS) {
        lenQ += barQ;
      }
      const holdEnd = lenQ - clickQ;
      if (holdEnd > lastSlot.offQ + lastSlot.durQ + EPS) {
        lastSlot.durQ = holdEnd - lastSlot.offQ;
      }
    }
    // 補到小節尾的部分也是休止
    let occupiedEnd = 0;
    for (const sl of slots) {
      occupiedEnd = Math.max(occupiedEnd, sl.offQ + sl.durQ);
    }
    for (const r of restSpans) {
      occupiedEnd = Math.max(occupiedEnd, r.offQ + r.durQ);
    }
    if (lenQ - occupiedEnd > EPS) {
      const prevRest = restSpans[restSpans.length - 1];
      if (prevRest && Math.abs(prevRest.offQ + prevRest.durQ - occupiedEnd) < EPS) {
        prevRest.durQ += lenQ - occupiedEnd;
      } else {
        restSpans.push({ offQ: occupiedEnd, durQ: lenQ - occupiedEnd });
      }
    }
    passQ = lenQ;
  }

  const passDur = passQ * qSec;
  const displayTranspose =
    typeof opts.displayTranspose === 'number' &&
    Number.isFinite(opts.displayTranspose)
      ? Math.round(opts.displayTranspose)
      : 0;
  const cadenceMode = resolveCadenceMode(cadence);
  // 整個練習只決定一次八度位移 O，使第一個調的主和弦根音落在 C3–B3（48–59）
  const firstTonicMidi = tonicMidis[0]! + displayTranspose;
  const firstRootTarget = 48 + (((firstTonicMidi % 12) + 12) % 12);
  const cadenceOctaveOffset = firstRootTarget - firstTonicMidi;
  const tonicRoman = resolvedKeyMode === 'minor' ? 'i' : 'I';

  /** 補幾個四分音符，才能讓 (目前位置 + extraQ) 落在小節線上 */
  const padToBarQ = (extraQ: number): number => {
    if (!phrasing) {
      return 0;
    }
    const posQ = tCursor / qSec + extraQ;
    const r = ((posQ % barQ) + barQ) % barQ;
    return r < 1e-6 || barQ - r < 1e-6 ? 0 : barQ - r;
  };

  for (let keyIndex = 0; keyIndex < tonicMidis.length; keyIndex++) {
    const tonicMidi = tonicMidis[keyIndex]! + displayTranspose;
    const key: Key = {
      tonicPc: ((tonicMidi % 12) + 12) % 12,
      mode: resolvedKeyMode,
    };

    /**
     * 樂句化的換調小節（照唱的感覺）：每個和弦彈一拍、接著空一拍讓人吸氣，例
     *   … 5 0 | C 0 C# 0 | 1 2 3 …
     * 第一個調前後都是同一個 I（I 0 I 0）。三拍子一小節放不下，改成「舊 I、新 I、空」。
     * 一小節只有兩下（2/4、6/8）時用兩小節。
     */
    // 5/7 導音：第二個和弦改成新調的 V/7（7、2、5），用屬和弦把人帶進新調的 Do
    const secondRoman = cadenceMode === 'leading' ? 'V/7' : tonicRoman;
    const phraseCadence: Array<{ atFelt: number; prev: boolean; roman: string }> =
      clicksPerBar === 3
        ? [
            { atFelt: 0, prev: true, roman: tonicRoman },
            { atFelt: 1, prev: false, roman: secondRoman },
          ]
        : [
            { atFelt: 0, prev: true, roman: tonicRoman },
            { atFelt: 2, prev: false, roman: secondRoman },
          ];
    const phraseCadenceFelt = clicksPerBar === 3 ? 3 : 4;

    if (phrasing) {
      // 提示和弦之前補空拍，使第一個音（或弱起後的第一個強拍）落在小節第一拍
      const cadenceFelt = cadenceMode === 'off' ? 0 : phraseCadenceFelt;
      tCursor += padToBarQ(cadenceFelt * clickQ + pickupQ) * qSec;
    }

    const keyStart = tCursor;

    if (phrasing && cadenceMode !== 'off') {
      const rootMidi = tonicMidi + cadenceOctaveOffset;
      const prevTonicMidi =
        keyIndex > 0 ? tonicMidis[keyIndex - 1]! + displayTranspose : tonicMidi;
      const prevKey: Key = {
        tonicPc: ((prevTonicMidi % 12) + 12) % 12,
        mode: resolvedKeyMode,
      };
      const prevRootMidi = prevTonicMidi + cadenceOctaveOffset;
      const barStart = tCursor;
      for (const step of phraseCadence) {
        const stepKey = step.prev ? prevKey : key;
        const stepRoot = step.prev ? prevRootMidi : rootMidi;
        chords.push({
          start: barStart + step.atFelt * beatSec,
          dur: beatSec,
          roman: step.roman,
          name: chordName(step.roman, stepKey),
          pcs: chordPitchClasses(step.roman, stepKey),
          midis:
            step.roman === 'V/7'
              ? leadingChordMidis(stepRoot)
              : tonicTriadMidis(stepRoot, resolvedKeyMode),
          role: 'cadence',
          keyIndex,
        });
      }
      if (keyIndex === 0 && cadenceIsCountIn && countInBeats > 0) {
        // 第一個調的和弦小節兼預備拍：預備拍聲從頭一路響到開唱前
        for (let i = 0; i * beatSec < barStart + phraseCadenceFelt * beatSec - 1e-6; i++) {
          clicks.push({ t: i * beatSec, accent: i % clicksPerBar === 0 });
        }
        metroFromIndex = clicks.length;
      }
      tCursor = barStart + phraseCadenceFelt * beatSec;
    } else if (cadenceMode === 'direct' || cadenceMode === 'leading') {
      const rootMidi = tonicMidi + cadenceOctaveOffset;
      const prevTonicMidi =
        keyIndex > 0 ? tonicMidis[keyIndex - 1]! + displayTranspose : tonicMidi;
      const prevKey: Key = {
        tonicPc: ((prevTonicMidi % 12) + 12) % 12,
        mode: resolvedKeyMode,
      };
      const prevRootMidi = prevTonicMidi + cadenceOctaveOffset;

      const steps: Array<{
        stepKey: Key;
        stepRoot: number;
        roman: string;
        beats: number;
      }> = [];

      if (cadenceMode === 'direct') {
        if (keyIndex > 0) {
          steps.push({ stepKey: prevKey, stepRoot: prevRootMidi, roman: tonicRoman, beats: 2 });
        }
        steps.push({ stepKey: key, stepRoot: rootMidi, roman: tonicRoman, beats: 2 });
      } else {
        if (keyIndex > 0) {
          steps.push({ stepKey: prevKey, stepRoot: prevRootMidi, roman: tonicRoman, beats: 1 });
        }
        steps.push({ stepKey: key, stepRoot: rootMidi, roman: tonicRoman, beats: 1 });
        steps.push({ stepKey: key, stepRoot: rootMidi, roman: 'V/7', beats: 1 });
        steps.push({ stepKey: key, stepRoot: rootMidi, roman: tonicRoman, beats: 1 });
      }

      for (const step of steps) {
        const dur = step.beats * beatSec;
        const midis =
          step.roman === 'V/7'
            ? leadingChordMidis(step.stepRoot)
            : tonicTriadMidis(step.stepRoot, resolvedKeyMode);
        chords.push({
          start: tCursor,
          dur,
          roman: step.roman,
          name: chordName(step.roman, step.stepKey),
          pcs: chordPitchClasses(step.roman, step.stepKey),
          midis,
          role: 'cadence',
          keyIndex,
        });
        tCursor += dur;
      }
    } else if (cadenceMode === 'single' && !phrasing) {
      // 1 拍極速不斷拍：只彈 1 拍新調一級和弦，下一拍直接開唱
      chords.push({
        start: tCursor,
        dur: beatSec,
        roman: tonicRoman,
        name: chordName(tonicRoman, key),
        pcs: chordPitchClasses(tonicRoman, key),
        role: 'cadence',
        keyIndex,
      });
      tCursor += beatSec;
    }

    const notesStart = tCursor;

    const emitPass = (pass: number, phase: 'listen' | 'sing') => {
      // 影子模式一律不彈和弦墊底；有換調引導和弦（cadence !== 'off'）時，唱的中間也不再產生 pad 墊底和弦
      if (
        mode !== 'shadow' &&
        cadenceMode === 'off' &&
        chordRomans.length > 0
      ) {
        const n = chordRomans.length;
        // 樂句化時和弦切換點對齊到拍
        const snap = (q: number) =>
          phrasing ? Math.round(q / clickQ) * clickQ : q;
        for (let ci = 0; ci < n; ci++) {
          const roman = chordRomans[ci]!;
          const sQ = snap((ci * passQ) / n);
          const eQ = ci === n - 1 ? passQ : snap(((ci + 1) * passQ) / n);
          if (eQ <= sQ) {
            continue;
          }
          chords.push({
            start: tCursor + sQ * qSec,
            dur: (eQ - sQ) * qSec,
            roman,
            name: chordName(roman, key),
            pcs: chordPitchClasses(roman, key),
            role: 'pad',
            keyIndex,
          });
        }
      }

      for (const slot of slots) {
        const start = tCursor + slot.offQ * qSec;
        const slotDur = slot.durQ * qSec;
        let dur = slotDur;
        if (isStaccato && slot.kind !== 'gap') {
          dur = slotDur * 0.5;
        } else if (slot.breath) {
          // 換氣：唱短一點（最多偷半拍、最多一半長度）
          dur = slotDur - Math.min(slotDur * 0.5, qSec * 0.5);
        }
        const midi = tonicMidi + slot.semitone;
        const endMidi =
          slot.endSemitone !== undefined
            ? tonicMidi + slot.endSemitone
            : undefined;
        notes.push({
          start,
          dur,
          midi,
          ...(endMidi !== undefined ? { endMidi } : {}),
          keyIndex,
          pass,
          phase:
            slot.kind === 'demo' ? 'listen' : slot.kind === 'gap' ? 'sing' : phase,
          ...(slot.kind === 'gap' ? { silent: true } : {}),
          ...(phrasing ? { beats: slot.durQ / noteBeats } : {}),
          ...(slot.breath && !isStaccato ? { breathAfter: true } : {}),
        });
      }

      if (phrasing) {
        for (const r of restSpans) {
          // 在小節內的位置：每遍從「小節第一拍前 pickupQ」開始
          for (const [, pieceQ, offInSpan] of splitRestByBar(
            r.offQ - pickupQ,
            r.durQ,
            barQ,
          ).reduce<Array<[number, number, number]>>((acc, [bp, len]) => {
            const used = acc.reduce((sum, x) => sum + x[1], 0);
            acc.push([bp, len, used]);
            return acc;
          }, [])) {
            rests.push({
              start: tCursor + (r.offQ + offInSpan) * qSec,
              dur: pieceQ * qSec,
              beats: pieceQ / noteBeats,
              keyIndex,
              pass,
            });
          }
        }
      }

      tCursor += passDur;
    };

    if (mode === 'listen-then-sing') {
      emitPass(0, 'listen');
    }
    for (let p = 0; p < repeats; p++) {
      emitPass(p, 'sing');
    }

    if (cadenceMode === 'single' && !phrasing) {
      // 每個調結束時彈 1 拍當前調一級和弦收尾，緊接下一調開頭引導（不斷拍）
      const roman = resolvedKeyMode === 'minor' ? 'i' : 'I';
      chords.push({
        start: tCursor,
        dur: beatSec,
        roman,
        name: chordName(roman, key),
        pcs: chordPitchClasses(roman, key),
        role: 'cadence',
        keyIndex,
      });
      tCursor += beatSec;
    }

    keys.push({
      index: keyIndex,
      tonicMidi,
      key,
      start: keyStart,
      notesStart,
      end: tCursor,
    });

    if (
      (cadenceMode !== 'single' || phrasing) &&
      keyIndex < tonicMidis.length - 1 &&
      restBeatsEff > 0
    ) {
      tCursor += restBeatsEff * beatSec;
    }
  }

  if (phrasing) {
    // 樂句化：整首補到小節尾，節拍器依拍號給重音（6/8 每小節兩下）
    tCursor += padToBarQ(0) * qSec;
    const metroClicks: ClickEvent[] = [];
    for (let i = metroFromIndex; ; i++) {
      const t = i * beatSec;
      if (t >= tCursor - 1e-6) {
        break;
      }
      metroClicks.push({ t, accent: i % clicksPerBar === 0 });
    }
    const barSec = barQ * qSec;
    const barTimes: number[] = [];
    for (let b = 0; b * barSec <= tCursor + 1e-6; b++) {
      barTimes.push(b * barSec);
    }
    return {
      keys,
      notes,
      chords,
      clicks,
      metroClicks,
      barTimes,
      beatSec,
      rests,
      total: tCursor,
    };
  }

  return {
    keys,
    notes,
    chords,
    clicks,
    total: tCursor,
  };
}
