import { describe, expect, it } from 'vitest';
import {
  computeTokenProgress,
  findKaraokeLineIndex,
  getKaraokeLineSnapshot,
  splitZhuyinReading,
} from '../karaokeLyrics';
import type { LyricLine } from '../lyrics';

const SAMPLE_LINES: LyricLine[] = [
  {
    time: 2.0,
    text: '夢一場',
    tokens: [
      { text: '夢', start: 2.0, end: 2.5, reading: 'ㄇㄥˋ' },
      { text: '一', start: 2.5, end: 3.0, reading: 'ㄧ' },
      { text: '場', start: 3.0, end: 4.0, reading: 'ㄔㄤˇ' },
    ],
  },
  {
    time: 5.0,
    text: '無時間標記的行',
    tokens: [],
  },
  {
    time: 8.0,
    text: '好了',
    tokens: [
      { text: '好', start: 8.0, end: 8.5, reading: 'ㄏㄠˇ' },
      { text: '了', start: 8.5, end: 9.0, reading: '˙ㄌㄜ', neutral: true },
    ],
  },
];

describe('karaokeLyrics 純函式', () => {
  it('findKaraokeLineIndex 依時間與字幕偏移找出目前行', () => {
    expect(findKaraokeLineIndex(SAMPLE_LINES, 1.0, 0)).toBe(-1);
    // 偏移 +1.2 秒時，1.0 + 1.2 = 2.2，已進入第 0 行
    expect(findKaraokeLineIndex(SAMPLE_LINES, 1.0, 1.2)).toBe(0);
    // 偏移 -0.5 秒時，5.2 - 0.5 = 4.7，仍在第 0 行
    expect(findKaraokeLineIndex(SAMPLE_LINES, 5.2, -0.5)).toBe(0);
    expect(findKaraokeLineIndex(SAMPLE_LINES, 5.2, 0)).toBe(1);
    expect(findKaraokeLineIndex(SAMPLE_LINES, 8.2, 0)).toBe(2);
  });

  it('computeTokenProgress 計算逐字進度並忽略 punct 與無時間 token', () => {
    expect(computeTokenProgress({ text: '夢', start: 2.0, end: 3.0 }, 2.5)).toBeCloseTo(0.5);
    expect(computeTokenProgress({ text: '夢', start: 2.0, end: 3.0 }, 1.5)).toBe(0);
    expect(computeTokenProgress({ text: '夢', start: 2.0, end: 3.0 }, 3.5)).toBe(1);
    expect(computeTokenProgress({ t: '，', kind: 'punct', start: 2.0, end: 2.5 }, 2.2)).toBeNull();
    expect(computeTokenProgress({ text: '無時間' }, 2.2)).toBeNull();
  });

  it('getKaraokeLineSnapshot 支援整行顯示、逐字上色與開唱倒數', () => {
    const before = getKaraokeLineSnapshot(SAMPLE_LINES, 0.5, 0);
    expect(before.currentIndex).toBe(-1);
    expect(before.countdownDots).toBe(2);
    expect(before.nextLine?.text).toBe('夢一場');

    const line0 = getKaraokeLineSnapshot(SAMPLE_LINES, 2.75, 0);
    expect(line0.currentIndex).toBe(0);
    expect(line0.nextLine?.text).toBe('無時間標記的行');
    expect(line0.tokens[0]?.progress).toBe(1);
    expect(line0.tokens[1]?.progress).toBeCloseTo(0.5);
    expect(line0.tokens[2]?.progress).toBe(0);

    // 無逐字時間的行 tokens 為空，由 UI 整行顯示 text
    const line1 = getKaraokeLineSnapshot(SAMPLE_LINES, 5.5, 0);
    expect(line1.currentLine?.text).toBe('無時間標記的行');
    expect(line1.tokens).toHaveLength(0);
  });

  it('splitZhuyinReading 正確拆解一般注音與輕聲', () => {
    expect(splitZhuyinReading('ㄇㄥˋ')).toEqual({
      symbols: ['ㄇ', 'ㄥ'],
      tone: 'ˋ',
      neutral: false,
    });
    expect(splitZhuyinReading('˙ㄌㄜ')).toEqual({
      symbols: ['ㄌ', 'ㄜ'],
      tone: '',
      neutral: true,
    });
    expect(splitZhuyinReading('abc')).toBeNull();
  });
});
