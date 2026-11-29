import type { Exercise, NoteEvent } from '../../core/exercise';
import type { JianpuAccidental } from '../../core/jianpu';
import { keyName, type Key } from '../../core/key';
import type { NoteDurationType } from '../../core/midiScore';
import {
  keySignaturePositions,
  staffPosition,
  type Clef,
} from '../../core/staff';
import { glyphScale } from '../Glyph';
import { fClef, gClef } from '../musicGlyphs';
import type { MidiBeamGroup } from './midiLayout';

export interface PassWindow {
  keyIndex: number;
  pass: number;
  phase: 'listen' | 'sing';
  isShadow?: boolean;
  start: number;
  end: number;
}

export interface ScoreLine {
  keyIndex: number;
  pass: number;
  phase: 'listen' | 'sing';
  isShadow?: boolean;
  /** 該遍音符陣列中的半開區間 [startIdx, endIdx) */
  noteRange: readonly [number, number];
  start: number;
  end: number;
  isCurrent: boolean;
  /** 預讀行首小字（例如「下一調 E♭」、「第 2 遍」）；目前行或無需標示時為 null */
  label: string | null;
  /** 是否為同一遍的後半段（長圖案拆兩行或三行） */
  isSamePassContinuation: boolean;
  /** 是否為淡色預覽行（若未指定，依 !isCurrent 決定） */
  isPreview?: boolean;
}

export interface NoteGlyph {
  x: number;
  position: number;
  accidental: JianpuAccidental;
  ledgerLines: number[];
  stemUp: boolean;
  endPosition?: number;
  midi: number;
  start: number;
  dur: number;
  endMidi?: number;
  /** 影子模式空拍（不發聲，譜上畫空心音符） */
  silent?: boolean;
  /** MIDI 樂譜擴充欄位（音階與影子模式不使用） */
  isRest?: boolean;
  durationType?: NoteDurationType;
  dotted?: boolean;
  tieFromPrev?: boolean;
  tieToNext?: boolean;
  barNumber?: number;
  beatIndex?: number;
  beamed?: boolean;
  beamGroupId?: number;
  jianpuUnderlines?: 0 | 1 | 2;
  jianpuDot?: boolean;
  jianpuSymbol?: '–';
  /** 音階練習換氣記號 ’ 的 x 位置（只有寫了 v 的音才有） */
  breathX?: number;
}

export interface StaffVerticalMetrics {
  stepY: number;
  lineSpacing: number;
  baseY: number;
  chordY: number;
}

/** 依練習時間表整理出所有（調性 × 遍數 × 階段）的顯示視窗 */
export function listPassWindows(ex: Exercise): PassWindow[] {
  if (ex.passWindows && ex.passWindows.length > 0) {
    return ex.passWindows.map((w) => ({ ...w }));
  }
  if (ex.notes.length === 0) {
    return [];
  }

  const shadowPassKeys = new Set<string>();
  for (const n of ex.notes) {
    if (n.silent) {
      shadowPassKeys.add(`${n.keyIndex}:${n.pass}`);
    }
  }

  const groups: {
    keyIndex: number;
    pass: number;
    phase: 'listen' | 'sing';
    isShadow: boolean;
    notes: NoteEvent[];
  }[] = [];

  for (const n of ex.notes) {
    const isShadowPass = shadowPassKeys.has(`${n.keyIndex}:${n.pass}`);
    const last = groups[groups.length - 1];
    if (
      last &&
      last.keyIndex === n.keyIndex &&
      last.pass === n.pass &&
      (isShadowPass || last.phase === n.phase)
    ) {
      last.notes.push(n);
    } else {
      groups.push({
        keyIndex: n.keyIndex,
        pass: n.pass,
        phase: isShadowPass ? 'sing' : n.phase,
        isShadow: isShadowPass,
        notes: [n],
      });
    }
  }

  return groups.map((g, idx) => {
    const start = g.notes[0]!.start;
    const next = groups[idx + 1];
    const keyBlock = ex.keys[g.keyIndex];
    let end: number;
    if (next && next.keyIndex === g.keyIndex) {
      end = next.notes[0]!.start;
    } else if (keyBlock) {
      end = keyBlock.end;
    } else {
      const lastNote = g.notes[g.notes.length - 1]!;
      end = lastNote.start + lastNote.dur;
    }
    return {
      keyIndex: g.keyIndex,
      pass: g.pass,
      phase: g.phase,
      ...(g.isShadow ? { isShadow: true } : {}),
      start,
      end: Math.max(end, start + 0.01),
    };
  });
}

/** 取得指定顯示視窗內的所有音符（影子模式包含交錯的示範音與空拍） */
export function notesForWindow(
  ex: Exercise,
  win: Pick<PassWindow, 'keyIndex' | 'pass' | 'phase' | 'isShadow'>,
): NoteEvent[] {
  if (win.isShadow) {
    return ex.notes.filter(
      (n) => n.keyIndex === win.keyIndex && n.pass === win.pass,
    );
  }
  return ex.notes.filter(
    (n) =>
      n.keyIndex === win.keyIndex &&
      n.pass === win.pass &&
      n.phase === win.phase,
  );
}

/** 取得指定秒數所在的練唱視窗；若在預備拍或換調空檔則回傳最接近的目標視窗 */
export function passWindow(ex: Exercise, sec: number): PassWindow | null {
  const windows = listPassWindows(ex);
  if (windows.length === 0) {
    return null;
  }

  if (sec < windows[0]!.start) {
    return windows[0]!;
  }

  for (const w of windows) {
    if (sec >= w.start && sec < w.end) {
      return w;
    }
  }

  for (let i = 0; i < windows.length - 1; i++) {
    const curr = windows[i]!;
    const next = windows[i + 1]!;
    if (sec >= curr.end && sec < next.start) {
      return next;
    }
  }

  return windows[windows.length - 1]!;
}

/** 將時間秒數線性對應至水平像素座標 [left, right] */
export function timeToX(
  t: number,
  windowStart: number,
  windowEnd: number,
  left: number,
  right: number,
): number {
  if (windowEnd <= windowStart || right <= left) {
    return left;
  }
  const ratio = (t - windowStart) / (windowEnd - windowStart);
  return left + ratio * (right - left);
}

/** 依線距與譜號字形 bbox 計算譜號與調號的水平起點 */
export function staffHeaderLayout(lineSpacing: number, clef: Clef = 'treble') {
  const clefGlyph = clef === 'bass' ? fClef : gClef;
  const scale = glyphScale(lineSpacing, clefGlyph.unitsPerEm);
  const clefLeft = Math.max(8, 0.75 * lineSpacing);
  const clefX = clefLeft - clefGlyph.bbox.x1 * scale;
  const clefWidth = (clefGlyph.bbox.x2 - clefGlyph.bbox.x1) * scale;
  const keySigStart = clefLeft + clefWidth + 0.4 * lineSpacing;
  const keySigStep = 1.05 * lineSpacing;
  return { clefLeft, clefX, clefWidth, keySigStart, keySigStep };
}

/** 依譜號、調號數量與線距計算五線譜左側保留寬度（含半個符頭寬） */
export function staffLeftPad(
  key: Key,
  clef: Clef,
  lineSpacing = 12,
): number {
  const sigCount = keySignaturePositions(key, clef).length;
  const { keySigStart, keySigStep } = staffHeaderLayout(lineSpacing, clef);
  const halfNoteWidth = 0.65 * lineSpacing;
  const gapAfterSig = sigCount > 0 ? 0.65 * lineSpacing : 0.35 * lineSpacing;
  return Math.ceil(
    keySigStart + sigCount * keySigStep + gapAfterSig + halfNoteWidth,
  );
}

/** 計算五線譜垂直比例與基準線位置，確保譜號、加線、符桿與和弦標記皆不裁切 */
export function computeStaffMetrics(
  positions: readonly { position: number; endPosition?: number }[],
  height: number,
  isTablet: boolean,
  extraBottomMargin = 0,
): StaffVerticalMetrics {
  // 基準範圍至少涵蓋上下加線各 2 條（pos = -4 音符下緣 -5 至 pos = +12 音符上緣 +13）與高音譜號完整 bbox
  let minPos = -5;
  let maxPos = 13;

  for (const p of positions) {
    const pos = p.position;
    const stemTip = pos < 4 ? pos + 7 : pos - 7;
    minPos = Math.min(minPos, pos - 1, stemTip);
    maxPos = Math.max(maxPos, pos + 1, stemTip);
    if (p.endPosition !== undefined) {
      minPos = Math.min(minPos, p.endPosition - 1);
      maxPos = Math.max(maxPos, p.endPosition + 1);
    }
  }

  // 和弦標記專用上方空間（位於 SVG 頂部，第五線與高音符桿上方）
  const chordLane = isTablet ? 24 : 16;
  const bottomMargin = (isTablet ? 10 : 6) + Math.max(0, extraBottomMargin);
  const usable = Math.max(18, height - chordLane - bottomMargin);
  const defaultStep = isTablet ? 9 : 7;
  const span = Math.max(18, maxPos - minPos);
  const stepY = Math.min(defaultStep, usable / span);

  const centerPos = (minPos + maxPos) / 2;
  const centerY = chordLane + usable / 2;
  const baseY = centerY + centerPos * stepY;

  return {
    stepY,
    lineSpacing: stepY * 2,
    baseY,
    chordY: isTablet ? 15 : 11,
  };
}

/** 計算目前視窗內每個音符的五線譜繪製資料 */
export function noteGlyphs(
  ex: Exercise,
  win: Pick<PassWindow, 'keyIndex' | 'pass' | 'phase' | 'isShadow' | 'start' | 'end'>,
  key: Key,
  clef: Clef,
  width: number,
  leftPad?: number,
  rightPad = 18,
  lineSpacing = 12,
  noteRange?: readonly [number, number],
): NoteGlyph[] {
  const left = leftPad ?? staffLeftPad(key, clef, lineSpacing);
  const right = Math.max(left + 1, width - rightPad);

  const allWinNotes = notesForWindow(ex, win);
  const winNotes = noteRange
    ? allWinNotes.slice(noteRange[0], noteRange[1])
    : allWinNotes;

  const noteGlyphList = winNotes.map((n) => {
    const x = timeToX(n.start, win.start, win.end, left, right);
    const sp = staffPosition(n.midi, key, clef);
    const endPosition =
      n.endMidi !== undefined
        ? staffPosition(n.endMidi, key, clef).position
        : undefined;

    return {
      x,
      position: sp.position,
      accidental: sp.accidental,
      ledgerLines: sp.ledgerLines,
      stemUp: sp.position < 4,
      ...(endPosition !== undefined ? { endPosition } : {}),
      midi: n.midi,
      start: n.start,
      dur: n.dur,
      ...(n.endMidi !== undefined ? { endMidi: n.endMidi } : {}),
      ...(n.silent ? { silent: true } : {}),
      ...scaleDurationGlyph(n.beats),
      ...(n.breathAfter
        ? {
            breathX:
              timeToX(n.start + n.dur, win.start, win.end, left, right) +
              lineSpacing * 0.35,
          }
        : {}),
    };
  });

  // 樂句化音階練習：把這一行時間範圍內的休止符插進來（照原譜顯示）
  const restGlyphs: NoteGlyph[] = (ex.rests ?? [])
    .filter(
      (r) =>
        r.keyIndex === win.keyIndex &&
        r.start >= win.start - 1e-6 &&
        r.start < win.end - 1e-6,
    )
    .map((r) => ({
      // 整小節休止符照譜面習慣放在小節正中間
      x: timeToX(
        scaleDurationGlyph(r.beats).durationType === 'whole'
          ? r.start + r.dur / 2
          : r.start,
        win.start,
        win.end,
        left,
        right,
      ),
      position: 4,
      accidental: '' as JianpuAccidental,
      ledgerLines: [],
      stemUp: false,
      midi: noteGlyphList[0]?.midi ?? 60,
      start: r.start,
      dur: r.dur,
      isRest: true,
      ...scaleDurationGlyph(r.beats),
    }));
  if (restGlyphs.length === 0) {
    return noteGlyphList;
  }
  return [...noteGlyphList, ...restGlyphs].sort((a, b) => a.start - b.start);
}

/** 樂句化音階練習：依譜面時值給五線譜音符種類與簡譜減時線（舊版一音一拍不加） */
function scaleDurationGlyph(
  beats: number | undefined,
): Partial<Pick<NoteGlyph, 'durationType' | 'dotted' | 'jianpuUnderlines' | 'jianpuDot'>> {
  if (beats === undefined || !Number.isFinite(beats) || beats <= 0) {
    return {};
  }
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
  const table: Array<[number, NoteDurationType, boolean, 0 | 1 | 2]> = [
    [0.25, 'sixteenth', false, 2],
    [0.375, 'sixteenth', true, 2],
    [0.5, 'eighth', false, 1],
    [0.75, 'eighth', true, 1],
    [1, 'quarter', false, 0],
    [1.5, 'quarter', true, 0],
    [2, 'half', false, 0],
    [3, 'half', true, 0],
    [4, 'whole', false, 0],
  ];
  for (const [b, type, dotted, ul] of table) {
    if (near(beats, b)) {
      return {
        durationType: type,
        ...(dotted ? { dotted: true, jianpuDot: true } : {}),
        ...(ul > 0 ? { jianpuUnderlines: ul } : {}),
      };
    }
  }
  if (beats > 4) {
    return { durationType: 'whole' };
  }
  if (beats > 2) {
    return { durationType: 'half' };
  }
  return {};
}

/** 找出目前秒數正在播放／演唱的音符索引；若不在任何音符區間內回傳 -1 */
export function currentNoteIndex(
  notes: readonly { start: number; dur: number }[],
  sec: number,
): number {
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!;
    if (sec >= n.start && sec < n.start + n.dur) {
      return i;
    }
  }
  return -1;
}

/** 計算預備拍倒數點狀態（進入第一個調性前顯示） */
export function countInDotStates(
  ex: Exercise,
  sec: number,
): { active: boolean; dots: boolean[] } {
  if (ex.clicks.length === 0 || ex.keys.length === 0) {
    return { active: false, dots: [] };
  }
  const firstKeyStart = ex.keys[0]!.start;
  if (sec >= firstKeyStart - 0.001) {
    return { active: false, dots: [] };
  }
  const dots = ex.clicks.map((c) => sec >= c.t - 0.001);
  return { active: true, dots };
}

/** 計算對音鋼琴的鍵盤範圍（兩端皆對齊 C，手機至少 2 個八度、平板至少 3 個八度） */
export function keyboardRange(
  exerciseLow: number,
  exerciseHigh: number,
  device: 'phone' | 'tablet',
): { low: number; high: number } {
  let low = Math.floor((exerciseLow - 2) / 12) * 12;
  let high = Math.ceil((exerciseHigh + 2) / 12) * 12;

  const minSemitones = (device === 'tablet' ? 3 : 2) * 12;
  let expandDown = true;

  while (high - low < minSemitones) {
    if (expandDown && low - 12 >= 24) {
      low -= 12;
    } else if (high + 12 <= 108) {
      high += 12;
    } else if (low - 12 >= 24) {
      low -= 12;
    } else {
      break;
    }
    expandDown = !expandDown;
  }

  return { low, high };
}

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);

/** 判斷 MIDI 音高是否為鋼琴黑鍵 */
export function isBlackKey(midi: number): boolean {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  return BLACK_PCS.has(pc);
}

/** 計算單一整數 MIDI 音鍵中心在鍵盤寬度中的正規化位置（0..1） */
function integerKeyCenterNorm(midi: number, low: number, high: number): number {
  const whiteMidis: number[] = [];
  for (let m = low; m <= high; m++) {
    if (!isBlackKey(m)) {
      whiteMidis.push(m);
    }
  }
  const whiteCount = whiteMidis.length;
  if (whiteCount === 0) {
    return 0.5;
  }

  if (!isBlackKey(midi)) {
    const idx = whiteMidis.indexOf(midi);
    if (idx !== -1) {
      return (idx + 0.5) / whiteCount;
    }
  } else {
    const leftWhiteIdx = whiteMidis.indexOf(midi - 1);
    if (leftWhiteIdx !== -1) {
      return (leftWhiteIdx + 1) / whiteCount;
    }
  }

  return midi <= low ? 0 : 1;
}

/** 依浮點 MIDI 音高內插計算鋼琴黃色指針的水平百分比（0..100） */
export function pianoNeedlePercent(
  midiFloat: number,
  low: number,
  high: number,
): number | null {
  if (!Number.isFinite(midiFloat)) {
    return null;
  }
  if (midiFloat < low - 0.5 || midiFloat > high + 0.5) {
    return null;
  }

  const clamped = Math.max(low, Math.min(high, midiFloat));
  const m0 = Math.floor(clamped);
  const m1 = Math.ceil(clamped);

  const c0 = integerKeyCenterNorm(m0, low, high);
  if (m0 === m1) {
    return c0 * 100;
  }
  const c1 = integerKeyCenterNorm(m1, low, high);
  const frac = clamped - m0;
  return (c0 * (1 - frac) + c1 * frac) * 100;
}

/** 取得首調簡譜標記用的主音名稱（例："D"、"B♭"） */
export function tonicLabel(key: Key): string {
  return keyName(key).split(' ')[0] ?? 'C';
}

const LONG_PASS_NOTE_THRESHOLD = 12;

interface InternalSegment {
  keyIndex: number;
  pass: number;
  phase: 'listen' | 'sing';
  isShadow?: boolean;
  noteRange: readonly [number, number];
  start: number;
  end: number;
  isSamePassContinuation: boolean;
}

function buildPreviewLabel(
  ex: Exercise,
  curr: InternalSegment,
  next: InternalSegment,
): string | null {
  if (next.keyIndex !== curr.keyIndex) {
    const nextKey = ex.keys[next.keyIndex]?.key;
    return nextKey ? `下一調 ${tonicLabel(nextKey)}` : '下一調';
  }
  if (next.pass !== curr.pass || next.phase !== curr.phase) {
    return next.phase === 'listen' ? '示範' : `第 ${next.pass + 1} 遍`;
  }
  return null;
}

/**
 * 樂句化音階練習：把「理想拆行音符索引」移到最近的小節線上，
 * 讓長圖案拆兩三行時每行都從小節開頭起算。沒有小節資訊時原樣回傳。
 */
function snapSplitIndexToBar(
  ex: Exercise,
  w: Pick<PassWindow, 'start' | 'end'>,
  winNotes: readonly NoteEvent[],
  idealIdx: number,
  minIdx: number,
  maxIdx: number,
): number {
  if (!ex.barTimes || ex.barTimes.length === 0 || maxIdx <= minIdx) {
    return idealIdx;
  }
  let best = idealIdx;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const t of ex.barTimes) {
    if (t <= w.start + 1e-6 || t >= w.end - 1e-6) {
      continue;
    }
    const idx = winNotes.findIndex((n) => n.start >= t - 1e-6);
    if (idx < minIdx || idx > maxIdx) {
      continue;
    }
    const dist = Math.abs(idx - idealIdx);
    if (dist < bestDist) {
      bestDist = dist;
      best = idx;
    }
  }
  return best;
}

/**
 * 樂句化音階練習：同一拍內連續的 8／16 分音符連成符槓（照原譜，4/4 兩個一組、6/8 三個一組）。
 * 會直接改 glyphs 的 stemUp／beamed／beamGroupId。
 */
export function buildScaleBeamGroups(
  glyphs: NoteGlyph[],
  beatSec: number,
): MidiBeamGroup[] {
  const groups: MidiBeamGroup[] = [];
  if (!(beatSec > 0)) {
    return groups;
  }
  const beamable = (g: NoteGlyph) =>
    !g.silent &&
    !g.isRest &&
    (g.durationType === 'eighth' || g.durationType === 'sixteenth');
  const beatOf = (g: NoteGlyph) => Math.floor(g.start / beatSec + 1e-6);
  let i = 0;
  while (i < glyphs.length) {
    const g = glyphs[i]!;
    if (!beamable(g)) {
      i++;
      continue;
    }
    const run = [i];
    let j = i + 1;
    while (j < glyphs.length && beamable(glyphs[j]!) && beatOf(glyphs[j]!) === beatOf(g)) {
      run.push(j);
      j++;
    }
    if (run.length >= 2) {
      let far = 0;
      for (const idx of run) {
        const d = glyphs[idx]!.position - 4;
        if (Math.abs(d) > Math.abs(far) || (Math.abs(d) === Math.abs(far) && d > far)) {
          far = d;
        }
      }
      const stemUp = far < 0;
      let extremePosition = glyphs[run[0]!]!.position;
      for (const idx of run) {
        const pos = glyphs[idx]!.position;
        extremePosition = stemUp
          ? Math.max(extremePosition, pos)
          : Math.min(extremePosition, pos);
      }
      const groupId = groups.length;
      groups.push({
        stemUp,
        extremePosition,
        notes: run.map((idx) => {
          const item = glyphs[idx]!;
          item.stemUp = stemUp;
          item.beamed = true;
          item.beamGroupId = groupId;
          return {
            glyphIndex: idx,
            x: item.x,
            position: item.position,
            durationType: item.durationType ?? 'eighth',
          };
        }),
      });
    }
    i = j;
  }
  return groups;
}

export interface ScaleBarline {
  x: number;
  /** 這一遍的結尾（畫在行尾） */
  isEnd: boolean;
}

/** 樂句化音階練習：這一行要畫的小節線 x 位置（畫在下一小節第一個音的前面一點） */
export function scaleBarlines(
  ex: Exercise,
  line: Pick<PassWindow, 'start' | 'end'>,
  glyphs: readonly Pick<NoteGlyph, 'x' | 'start'>[],
  left: number,
  right: number,
  lineSpacing: number,
): ScaleBarline[] {
  if (!ex.barTimes || ex.barTimes.length === 0) {
    return [];
  }
  const out: ScaleBarline[] = [];
  for (const t of ex.barTimes) {
    if (t <= line.start + 1e-6 || t > line.end + 1e-6) {
      continue;
    }
    if (Math.abs(t - line.end) < 1e-6) {
      out.push({ x: right, isEnd: true });
      continue;
    }
    const baseX = timeToX(t, line.start, line.end, left, right);
    let prevX = left;
    for (const g of glyphs) {
      if (g.start < t - 1e-6) {
        prevX = g.x;
      }
    }
    const gap = Math.max(0, baseX - prevX);
    out.push({ x: baseX - Math.min(lineSpacing * 1.1, gap * 0.45), isEnd: false });
  }
  return out;
}

/**
 * 規劃樂譜要顯示的 1 或 2 行內容（翻頁式交替，不整片滾動）：
 * - 單行空間：只回傳目前這一遍
 * - 雙行空間：
 *   - 音數 ≤ 12：目前遍 + 下一遍（或下一調）預讀
 *   - 音數 > 12：拆成前半與後半兩行，唱完第一行接到第二行並翻頁更新第一行
 */
export function scoreLines(
  ex: Exercise,
  sec: number,
  maxLines: number,
): ScoreLine[] {
  const windows = listPassWindows(ex);
  if (windows.length === 0) {
    return [];
  }

  const activeWin = passWindow(ex, sec);
  if (!activeWin) {
    return [];
  }

  if (maxLines <= 1) {
    const count = notesForWindow(ex, activeWin).length;
    return [
      {
        keyIndex: activeWin.keyIndex,
        pass: activeWin.pass,
        phase: activeWin.phase,
        ...(activeWin.isShadow ? { isShadow: true } : {}),
        noteRange: [0, count],
        start: activeWin.start,
        end: activeWin.end,
        isCurrent: true,
        label: null,
        isSamePassContinuation: false,
      },
    ];
  }

  const segments: InternalSegment[] = [];
  for (const w of windows) {
    const winNotes = notesForWindow(ex, w);
    const shadowProp = w.isShadow ? { isShadow: true } : {};
    if (winNotes.length > LONG_PASS_NOTE_THRESHOLD) {
      const mid = snapSplitIndexToBar(
        ex,
        w,
        winNotes,
        Math.ceil(winNotes.length / 2),
        1,
        winNotes.length - 1,
      );
      const splitTime = Math.max(w.start + 0.005, winNotes[mid]!.start);
      segments.push({
        keyIndex: w.keyIndex,
        pass: w.pass,
        phase: w.phase,
        ...shadowProp,
        noteRange: [0, mid],
        start: w.start,
        end: splitTime,
        isSamePassContinuation: false,
      });
      segments.push({
        keyIndex: w.keyIndex,
        pass: w.pass,
        phase: w.phase,
        ...shadowProp,
        noteRange: [mid, winNotes.length],
        start: splitTime,
        end: Math.max(w.end, splitTime + 0.01),
        isSamePassContinuation: true,
      });
    } else {
      segments.push({
        keyIndex: w.keyIndex,
        pass: w.pass,
        phase: w.phase,
        ...shadowProp,
        noteRange: [0, winNotes.length],
        start: w.start,
        end: w.end,
        isSamePassContinuation: false,
      });
    }
  }

  let activeSegIdx = segments.findIndex(
    (s) =>
      s.keyIndex === activeWin.keyIndex &&
      s.pass === activeWin.pass &&
      s.phase === activeWin.phase &&
      sec >= s.start &&
      sec < s.end,
  );

  if (activeSegIdx === -1) {
    activeSegIdx = segments.findIndex(
      (s) =>
        s.keyIndex === activeWin.keyIndex &&
        s.pass === activeWin.pass &&
        s.phase === activeWin.phase,
    );
    if (activeSegIdx === -1) {
      activeSegIdx = 0;
    } else if (
      segments[activeSegIdx + 1]?.isSamePassContinuation &&
      sec >= segments[activeSegIdx + 1]!.start
    ) {
      activeSegIdx += 1;
    }
  }

  const curr = segments[activeSegIdx]!;
  const next = segments[activeSegIdx + 1] ?? null;

  const currLine: ScoreLine = {
    ...curr,
    isCurrent: true,
    label: null,
  };

  if (!next) {
    return [currLine];
  }

  const nextLine: ScoreLine = {
    ...next,
    isCurrent: false,
    label: buildPreviewLabel(ex, curr, next),
  };

  // 翻頁式交替：偶數段在第一行唱、第二行預讀；奇數段在第二行唱、第一行更新為再下一段預讀
  if (activeSegIdx % 2 === 0) {
    return [currLine, nextLine];
  }
  return [nextLine, currLine];
}

/**
 * 直放三行樂譜的單遍音符拆分規則：
 * - ≤ 16 個音（每行最多 8 個音）：平均分成兩行（例 7 → [4, 3]、15 → [8, 7]、1 → [1]）
 * - > 16 個音：平均分成三行（例 20 → [7, 7, 6]），三行皆顯示目前這一遍
 */
export function splitNotesIntoPortraitLines(noteCount: number): number[] {
  if (!Number.isFinite(noteCount) || noteCount <= 0) {
    return [];
  }
  const n = Math.floor(noteCount);
  if (n === 1) {
    return [1];
  }
  if (n <= 16) {
    const first = Math.ceil(n / 2);
    return [first, n - first];
  }
  const base = Math.floor(n / 3);
  const rem = n % 3;
  return [
    base + (rem > 0 ? 1 : 0),
    base + (rem > 1 ? 1 : 0),
    base,
  ];
}

function buildSegmentsForPass(
  ex: Exercise,
  w: PassWindow,
): InternalSegment[] {
  const winNotes = notesForWindow(ex, w);
  const shadowProp = w.isShadow ? { isShadow: true } : {};
  const counts = splitNotesIntoPortraitLines(winNotes.length);
  if (ex.barTimes && counts.length > 1) {
    // 拆行點對齊小節線
    let acc = 0;
    let prevIdx = 0;
    for (let i = 0; i < counts.length - 1; i++) {
      acc += counts[i]!;
      const remainingLines = counts.length - 1 - i;
      const idx = snapSplitIndexToBar(
        ex,
        w,
        winNotes,
        acc,
        prevIdx + 1,
        winNotes.length - remainingLines,
      );
      counts[i] = idx - prevIdx;
      prevIdx = idx;
    }
    counts[counts.length - 1] = winNotes.length - prevIdx;
  }
  if (counts.length === 0) {
    return [
      {
        keyIndex: w.keyIndex,
        pass: w.pass,
        phase: w.phase,
        ...shadowProp,
        noteRange: [0, 0],
        start: w.start,
        end: w.end,
        isSamePassContinuation: false,
      },
    ];
  }

  const segs: InternalSegment[] = [];
  let offset = 0;
  for (let i = 0; i < counts.length; i++) {
    const count = counts[i]!;
    const startOffset = offset;
    const endOffset = offset + count;
    const prevEnd = i === 0 ? w.start : segs[i - 1]!.end;
    let endTime: number;
    if (i === counts.length - 1) {
      endTime = Math.max(w.end, prevEnd + 0.01);
    } else {
      const nextNote = winNotes[endOffset];
      endTime = Math.max(prevEnd + 0.005, nextNote ? nextNote.start : prevEnd + 0.01);
    }
    segs.push({
      keyIndex: w.keyIndex,
      pass: w.pass,
      phase: w.phase,
      ...shadowProp,
      noteRange: [startOffset, endOffset],
      start: prevEnd,
      end: endTime,
      isSamePassContinuation: i > 0,
    });
    offset = endOffset;
  }
  return segs;
}

/**
 * 規劃手機直放模式的三行樂譜：
 * - 目前這一遍拆成兩行（≤16 音）或三行（>16 音）
 * - 若目前這一遍為兩行（或一行），第三行為下一遍／下一個調預覽（淡色）
 */
export function scoreLinesPortrait(
  ex: Exercise,
  sec: number,
  maxLines: 1 | 2 | 3 = 3,
): ScoreLine[] {
  const windows = listPassWindows(ex);
  if (windows.length === 0) {
    return [];
  }

  const activeWinIdx = (() => {
    const activeWin = passWindow(ex, sec);
    if (!activeWin) return 0;
    const idx = windows.findIndex(
      (w) =>
        w.keyIndex === activeWin.keyIndex &&
        w.pass === activeWin.pass &&
        w.phase === activeWin.phase,
    );
    return idx >= 0 ? idx : 0;
  })();

  const activeWin = windows[activeWinIdx]!;
  const currSegs = buildSegmentsForPass(ex, activeWin);

  if (maxLines <= 1) {
    const seg =
      currSegs.find((s) => sec >= s.start && sec < s.end) ?? currSegs[0]!;
    return [
      {
        ...seg,
        isCurrent: true,
        label: null,
        isPreview: false,
      },
    ];
  }

  let activeSegInPass = currSegs.findIndex(
    (s) => sec >= s.start && sec < s.end,
  );
  if (activeSegInPass === -1) {
    activeSegInPass =
      sec >= currSegs[currSegs.length - 1]!.end ? currSegs.length - 1 : 0;
  }

  // 若目前這遍已拆成 3 行（> 16 音），三行皆顯示目前這遍
  if (currSegs.length >= 3) {
    const lines = currSegs.map((seg, idx) => ({
      ...seg,
      isCurrent: idx === activeSegInPass,
      label: null,
      isPreview: false,
    }));
    if (maxLines === 2) {
      const pairStart = Math.min(activeSegInPass, lines.length - 2);
      return lines.slice(pairStart, pairStart + 2);
    }
    return lines.slice(0, maxLines);
  }

  const result: ScoreLine[] = currSegs.map((seg, idx) => ({
    ...seg,
    isCurrent: idx === activeSegInPass,
    label: null,
    isPreview: false,
  }));

  if (result.length < maxLines) {
    const nextWin = windows[activeWinIdx + 1] ?? null;
    if (nextWin) {
      const nextSegs = buildSegmentsForPass(ex, nextWin);
      const nextSeg0 = nextSegs[0]!;
      result.push({
        ...nextSeg0,
        isCurrent: false,
        isSamePassContinuation: false,
        label: buildPreviewLabel(ex, currSegs[0]!, nextSeg0),
        isPreview: true,
      });
    }
  }

  return result;
}

export interface MidiScorePage {
  keyIndex: number;
  pass: number;
  phase: 'listen' | 'sing';
  noteRange: readonly [number, number];
  start: number;
  end: number;
  pageIndex: number;
  totalPages: number;
}

/** 依可用寬度計算 MIDI 每頁最多容納的音符數（確保每個音至少約 18–22 px） */
export function midiMaxNotesPerPage(availableWidth: number): number {
  const safeW = Number.isFinite(availableWidth) ? Math.max(120, availableWidth) : 600;
  return Math.max(4, Math.min(16, Math.floor(safeW / 22)));
}

/** 將 MIDI Exercise 的各遍旋律依寬度切分為時間連續的樂譜頁 */
export function buildMidiScorePages(
  ex: Exercise,
  availableWidth: number,
): MidiScorePage[] {
  const windows = listPassWindows(ex);
  if (windows.length === 0) {
    return [];
  }

  const maxPerPage = midiMaxNotesPerPage(availableWidth);
  const rawPages: Omit<MidiScorePage, 'pageIndex' | 'totalPages'>[] = [];

  for (const w of windows) {
    const winNotes = ex.notes.filter(
      (n) =>
        n.keyIndex === w.keyIndex && n.pass === w.pass && n.phase === w.phase,
    );
    if (winNotes.length === 0) {
      rawPages.push({
        keyIndex: w.keyIndex,
        pass: w.pass,
        phase: w.phase,
        noteRange: [0, 0],
        start: w.start,
        end: w.end,
      });
      continue;
    }

    const numPages = Math.max(1, Math.ceil(winNotes.length / maxPerPage));
    const baseSize = Math.floor(winNotes.length / numPages);
    const rem = winNotes.length % numPages;

    let offset = 0;
    let cursorTime = w.start;
    for (let i = 0; i < numPages; i++) {
      const count = baseSize + (i < rem ? 1 : 0);
      const startIdx = offset;
      const endIdx = offset + count;
      const pageStart = cursorTime;
      let pageEnd: number;
      if (i === numPages - 1) {
        pageEnd = Math.max(pageStart + 0.01, w.end);
      } else {
        const nextNote = winNotes[endIdx];
        pageEnd = Math.max(
          pageStart + 0.01,
          nextNote ? nextNote.start : pageStart + 0.01,
        );
      }
      rawPages.push({
        keyIndex: w.keyIndex,
        pass: w.pass,
        phase: w.phase,
        noteRange: [startIdx, endIdx],
        start: pageStart,
        end: pageEnd,
      });
      offset = endIdx;
      cursorTime = pageEnd;
    }
  }

  const totalPages = rawPages.length;
  return rawPages.map((p, pageIndex) => ({
    ...p,
    pageIndex,
    totalPages,
  }));
}

/** 依目前播放秒數找出對應的 MIDI 樂譜頁碼（0 起算） */
export function midiPageIndexAtTime(
  pages: readonly MidiScorePage[],
  sec: number,
): number {
  if (pages.length === 0) {
    return 0;
  }
  if (sec < pages[0]!.start) {
    return 0;
  }
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]!;
    if (sec >= p.start && sec < p.end) {
      return i;
    }
  }
  return pages.length - 1;
}

/** 規劃 MIDI 練唱的樂譜顯示行（目前頁＋後續預覽頁，隨播放自動換頁） */
export function midiScoreLines(
  ex: Exercise,
  sec: number,
  maxLines: number,
  availableWidth: number,
): ScoreLine[] {
  const pages = buildMidiScorePages(ex, availableWidth);
  if (pages.length === 0) {
    return [];
  }

  const activeIdx = midiPageIndexAtTime(pages, sec);
  const count = Math.max(1, Math.min(maxLines, pages.length - activeIdx));
  const lines: ScoreLine[] = [];

  for (let i = 0; i < count; i++) {
    const page = pages[activeIdx + i]!;
    const isCurrent = i === 0;
    const prevPage = activeIdx + i > 0 ? pages[activeIdx + i - 1]! : null;
    const isSamePassContinuation =
      prevPage !== null &&
      prevPage.keyIndex === page.keyIndex &&
      prevPage.pass === page.pass &&
      prevPage.phase === page.phase;
    lines.push({
      keyIndex: page.keyIndex,
      pass: page.pass,
      phase: page.phase,
      noteRange: page.noteRange,
      start: page.start,
      end: page.end,
      isCurrent,
      label: isCurrent
        ? null
        : `第 ${page.pageIndex + 1}/${page.totalPages} 頁`,
      isSamePassContinuation,
      isPreview: !isCurrent,
    });
  }

  return lines;
}

/** 依新舊 BPM 等比換算播放秒數（以拍為單位維持相同位置） */
export function rescaleTime(
  sec: number,
  oldBpm: number,
  newBpm: number,
): number {
  if (
    !Number.isFinite(sec) ||
    !Number.isFinite(oldBpm) ||
    !Number.isFinite(newBpm) ||
    oldBpm <= 0 ||
    newBpm <= 0
  ) {
    return Math.max(0, sec || 0);
  }
  return Math.max(0, (sec * oldBpm) / newBpm);
}

export interface PatternTitleLayout {
  fontSize: number;
  ellipsis: boolean;
}

/** 估算音型名稱的字寬（CJK 全形 = 1.0em、ASCII = 0.6em），乘上 (1 + 字距) */
export function estimatePatternTitleWidthEm(
  textOrCharCount: string | number,
  letterSpacing = 0.08,
): number {
  const spacingMul = 1 + (Number.isFinite(letterSpacing) ? letterSpacing : 0);
  if (typeof textOrCharCount === 'number') {
    if (!Number.isFinite(textOrCharCount) || textOrCharCount <= 0) {
      return 0;
    }
    return textOrCharCount * spacingMul;
  }
  let emSum = 0;
  for (const ch of textOrCharCount) {
    const code = ch.codePointAt(0) ?? 0;
    emSum += code <= 0x7f ? 0.6 : 1.0;
  }
  return emSum * spacingMul;
}

/**
 * 計算播放列中間音型名稱的自動字級與是否需要省略號：
 * - 最大字高 = barHeight × 0.70
 * - 最小字高 = 最大 × 0.45
 * - 只有低於最小字級仍放不下時才顯示 ellipsis
 */
export function computePatternTitleLayout(
  availableWidth: number,
  textOrCharCount: string | number,
  barHeight: number,
  letterSpacing = 0.08,
): PatternTitleLayout {
  const safeBarH = Number.isFinite(barHeight) && barHeight > 0 ? barHeight : 30;
  const maxFont = safeBarH * 0.7;
  const minFont = maxFont * 0.45;
  const units = estimatePatternTitleWidthEm(textOrCharCount, letterSpacing);
  if (units <= 0) {
    return { fontSize: maxFont, ellipsis: false };
  }
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) {
    return { fontSize: minFont, ellipsis: true };
  }
  const rawFitted = availableWidth / units;
  return {
    fontSize: Math.max(minFont, Math.min(maxFont, rawFitted)),
    ellipsis: rawFitted < minFont,
  };
}

/**
 * 計算播放列中間音型名稱的自動字級（px）：
 * - 最大字高 = barHeight × 0.70
 * - 實際字級 = min(最大, availableWidth / 字寬估算)
 * - 最小字高 = 最大 × 0.45
 */
export function computePatternTitleFontSize(
  availableWidth: number,
  textOrCharCount: string | number,
  barHeight: number,
  letterSpacing = 0.08,
): number {
  return computePatternTitleLayout(
    availableWidth,
    textOrCharCount,
    barHeight,
    letterSpacing,
  ).fontSize;
}
