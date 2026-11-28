import { validReading, type LyricLine, type LyricToken } from './lyrics';

const ZHUYIN_SYMBOLS =
  'ㄅㄆㄇㄈㄉㄊㄋㄌㄍㄎㄏㄐㄑㄒㄓㄔㄕㄖㄗㄘㄙㄚㄛㄜㄝㄞㄟㄠㄡㄢㄣㄤㄥㄦㄧㄨㄩㄪㄫㄬ';
const SPLIT_READING_RE = new RegExp(`^(˙)?([${ZHUYIN_SYMBOLS}]{1,4})([ˊˇˋ])?$`);

export interface SplitZhuyin {
  symbols: string[];
  tone: string;
  neutral: boolean;
}

export interface KaraokeTokenLike {
  text?: string;
  t?: string;
  kind?: 'han' | 'latin' | 'punct';
  start?: number;
  end?: number;
  reading?: string;
  neutral?: boolean;
}

export interface KaraokeTokenState {
  text: string;
  progress: number;
  isPunct: boolean;
  reading?: string;
  neutral?: boolean;
}

export interface KaraokeLineSnapshot {
  effectiveTime: number;
  currentIndex: number;
  currentLine: LyricLine | null;
  nextLine: LyricLine | null;
  countdownDots: number;
  tokens: KaraokeTokenState[];
}

/** 拆解注音字串為直排符號、聲調與輕聲旗標 */
export function splitZhuyinReading(v: unknown): SplitZhuyin | null {
  if (!validReading(v)) return null;
  const m = v.match(SPLIT_READING_RE);
  if (!m || !m[2]) return null;
  return {
    symbols: [...m[2]],
    tone: m[3] ?? '',
    neutral: Boolean(m[1]),
  };
}

/** 計算單一 token 在指定時間的演唱進度（0..1）；無時間或標點回傳 null */
export function computeTokenProgress(
  token: KaraokeTokenLike,
  timeSec: number,
): number | null {
  if (token.kind === 'punct') return null;
  if (
    typeof token.start !== 'number' ||
    typeof token.end !== 'number' ||
    !Number.isFinite(token.start) ||
    !Number.isFinite(token.end)
  ) {
    return null;
  }
  const span = Math.max(0.04, token.end - token.start);
  return Math.min(1, Math.max(0, (timeSec - token.start) / span));
}

function lineFirstStart(line?: LyricLine | null): number | null {
  if (!line) return null;
  for (const tok of line.tokens) {
    if (typeof tok.start === 'number' && Number.isFinite(tok.start)) {
      return tok.start;
    }
  }
  return null;
}

function lineLastEnd(line?: LyricLine | null): number | null {
  if (!line) return null;
  for (let i = line.tokens.length - 1; i >= 0; i--) {
    const tok = line.tokens[i]!;
    if (typeof tok.end === 'number' && Number.isFinite(tok.end)) {
      return tok.end;
    }
  }
  return null;
}

/** 計算每行歌詞的切換時間（秒），確保單調遞增且不早於前一行結束 */
export function computeKaraokeSwitchTimes(lines: readonly LyricLine[]): number[] {
  const out: number[] = [];
  let previousEnd: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const timed = line.tokens.length > 0;
    const first = timed ? lineFirstStart(line) : null;
    let sw = first === null ? line.time : Math.min(line.time, first);
    if (previousEnd !== null && sw < previousEnd) {
      sw = first === null ? previousEnd : Math.min(previousEnd, first);
    }
    const prevSw = out[out.length - 1];
    if (prevSw !== undefined && sw < prevSw) {
      sw = prevSw;
    }
    out.push(sw);
    previousEnd = timed ? lineLastEnd(line) : null;
  }
  return out;
}

/** 依目前播放時間與字幕偏移（秒）找出目前行索引；尚未開始回傳 -1 */
export function findKaraokeLineIndex(
  lines: readonly LyricLine[],
  timeSec: number,
  offsetSec = 0,
): number {
  if (lines.length === 0) return -1;
  const effectiveTime = Math.max(0, timeSec + offsetSec);
  const switches = computeKaraokeSwitchTimes(lines);
  let cur = -1;
  for (let i = 0; i < switches.length; i++) {
    if (switches[i]! <= effectiveTime) {
      cur = i;
    } else {
      break;
    }
  }
  return cur;
}

/** 計算開唱倒數圓點數量（3 秒內回傳 3..1，否則 0） */
export function computeCountdownDots(
  line: LyricLine | null | undefined,
  effectiveTime: number,
  windowSec = 3,
): number {
  if (!line) return 0;
  const start = lineFirstStart(line) ?? line.time;
  const left = start - effectiveTime;
  return left > 0 && left <= windowSec ? Math.ceil(left) : 0;
}

/** 取得目前播放時間的字幕快照（目前行、下一行、逐字進度與倒數） */
export function getKaraokeLineSnapshot(
  lines: readonly LyricLine[],
  timeSec: number,
  offsetSec = 0,
): KaraokeLineSnapshot {
  const effectiveTime = Math.max(0, timeSec + offsetSec);
  const currentIndex = findKaraokeLineIndex(lines, timeSec, offsetSec);
  if (currentIndex < 0) {
    const firstLine = lines[0] ?? null;
    return {
      effectiveTime,
      currentIndex: -1,
      currentLine: null,
      nextLine: firstLine,
      countdownDots: computeCountdownDots(firstLine, effectiveTime),
      tokens: [],
    };
  }

  const currentLine = lines[currentIndex] ?? null;
  const nextLine = lines[currentIndex + 1] ?? null;
  const countdownDots = computeCountdownDots(currentLine, effectiveTime);

  const tokens: KaraokeTokenState[] = currentLine
    ? currentLine.tokens.map((tok: LyricToken & { kind?: 'han' | 'latin' | 'punct' }) => {
        const isPunct = tok.kind === 'punct';
        const prog = computeTokenProgress(tok, effectiveTime);
        const progress =
          prog !== null
            ? prog
            : !isPunct && effectiveTime >= currentLine.time
              ? 1
              : 0;
        return {
          text: tok.text,
          progress,
          isPunct,
          ...(tok.reading ? { reading: tok.reading } : {}),
          ...(tok.neutral ? { neutral: true } : {}),
        };
      })
    : [];

  return {
    effectiveTime,
    currentIndex,
    currentLine,
    nextLine,
    countdownDots,
    tokens,
  };
}
