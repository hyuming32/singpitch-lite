import { getKaraokeLineSnapshot } from './karaokeLyrics';
import type { LyricLine } from './lyrics';

export interface KaraokeLyricPreview {
  /** 預覽歌詞純文字 */
  text: string;
  /** 狀態標籤（前奏或間奏）；位於歌詞行內時為 null */
  tag: '前奏' | '間奏' | null;
}

/** 將歌曲秒數換算為時間軌比例（0..1） */
export function songSecToSeekRatio(
  songSec: number,
  durationSec: number,
): number {
  if (
    !Number.isFinite(songSec) ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0
  ) {
    return 0;
  }
  return Math.max(0, Math.min(1, songSec / durationSec));
}

/** 將時間軌比例（0..1）換算為歌曲秒數 */
export function seekRatioToSongSec(
  ratio: number,
  durationSec: number,
): number {
  if (
    !Number.isFinite(ratio) ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0
  ) {
    return 0;
  }
  const clamped = Math.max(0, Math.min(1, ratio));
  return clamped * durationSec;
}

/** 依播放速度百分比（例如 80、100、120）將歌曲秒數換算為實際播放顯示秒數 */
export function songSecToDisplaySec(
  songSec: number,
  speedPercent: number,
): number {
  if (!Number.isFinite(songSec) || songSec <= 0) {
    return 0;
  }
  const rate =
    Number.isFinite(speedPercent) && speedPercent > 0
      ? speedPercent / 100
      : 1;
  return songSec / rate;
}

/** 將秒數格式化為 M:SS 時間字串 */
export function formatKaraokeTime(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function getLineLastEnd(line: LyricLine): number | null {
  let maxEnd: number | null = null;
  for (const tok of line.tokens) {
    if (typeof tok.end === 'number' && Number.isFinite(tok.end)) {
      if (maxEnd === null || tok.end > maxEnd) {
        maxEnd = tok.end;
      }
    }
  }
  return maxEnd;
}

/** 依歌曲秒數與字幕偏移（秒）找出拖動預覽泡泡要顯示的歌詞行 */
export function findKaraokePreviewLyric(
  lines: readonly LyricLine[],
  songSec: number,
  offsetSec = 0,
): KaraokeLyricPreview | null {
  if (lines.length === 0) return null;

  const snap = getKaraokeLineSnapshot(lines, songSec, offsetSec);
  if (snap.currentIndex < 0) {
    const firstText = snap.nextLine?.text.trim() ?? '';
    return firstText ? { text: firstText, tag: '前奏' } : null;
  }

  const curLine = snap.currentLine;
  if (!curLine) return null;

  const lastEnd = getLineLastEnd(curLine);
  if (lastEnd !== null && snap.effectiveTime > lastEnd && snap.nextLine) {
    const nextText = snap.nextLine.text.trim();
    if (nextText) {
      return { text: nextText, tag: '間奏' };
    }
  }

  const curText = curLine.text.trim();
  return curText ? { text: curText, tag: null } : null;
}

/** 計算每行歌詞起點在時間軌上的正規化位置（0..1），並依字幕偏移對齊 */
export function computeKaraokeLyricTicks(
  lines: readonly LyricLine[],
  durationSec: number,
  offsetSec = 0,
): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return [];
  }
  const ticks: number[] = [];
  for (const line of lines) {
    // 字幕有效時間為 timeSec + offsetSec，因此歌詞起點對應的歌曲秒數為 line.time - offsetSec
    const songSec = line.time - offsetSec;
    if (Number.isFinite(songSec) && songSec >= 0 && songSec <= durationSec) {
      ticks.push(songSec / durationSec);
    }
  }
  return ticks;
}
