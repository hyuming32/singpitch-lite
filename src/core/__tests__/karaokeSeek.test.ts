import { describe, expect, it } from 'vitest';
import {
  computeKaraokeLyricTicks,
  findKaraokePreviewLyric,
  formatKaraokeTime,
  seekRatioToSongSec,
  songSecToDisplaySec,
  songSecToSeekRatio,
} from '../karaokeSeek';
import type { LyricLine } from '../lyrics';

const SAMPLE_LINES: LyricLine[] = [
  {
    time: 10,
    text: '第一句歌詞',
    tokens: [
      { text: '第', start: 10, end: 11 },
      { text: '一', start: 11, end: 12 },
      { text: '句', start: 12, end: 13 },
      { text: '歌', start: 13, end: 14 },
      { text: '詞', start: 14, end: 15 },
    ],
  },
  {
    time: 22,
    text: '第二句歌詞',
    tokens: [
      { text: '第', start: 22, end: 23 },
      { text: '二', start: 23, end: 24 },
      { text: '句', start: 24, end: 25 },
      { text: '歌', start: 25, end: 26 },
      { text: '詞', start: 26, end: 27 },
    ],
  },
];

describe('karaokeSeek 純函式', () => {
  it('(a) 比例、歌曲秒數與實際播放顯示秒數換算（含 80%、120% 速度）', () => {
    expect(songSecToSeekRatio(90, 180)).toBeCloseTo(0.5);
    expect(songSecToSeekRatio(-5, 180)).toBe(0);
    expect(songSecToSeekRatio(200, 180)).toBe(1);
    expect(songSecToSeekRatio(10, 0)).toBe(0);

    expect(seekRatioToSongSec(0.5, 180)).toBeCloseTo(90);
    expect(seekRatioToSongSec(-0.2, 180)).toBe(0);
    expect(seekRatioToSongSec(1.5, 180)).toBe(180);

    // 3:00 (180s) 在 100%、80%、120% 速度下的實際播放時間
    expect(formatKaraokeTime(songSecToDisplaySec(180, 100))).toBe('3:00');
    expect(formatKaraokeTime(songSecToDisplaySec(180, 80))).toBe('3:45');
    expect(formatKaraokeTime(songSecToDisplaySec(180, 120))).toBe('2:30');
    expect(songSecToDisplaySec(0, 80)).toBe(0);
  });

  it('(b) 依歌曲秒數找預覽歌詞行（含前奏、行間間奏、字幕偏移）', () => {
    // 前奏（第 1 句 10s 之前）
    expect(findKaraokePreviewLyric(SAMPLE_LINES, 3, 0)).toEqual({
      text: '第一句歌詞',
      tag: '前奏',
    });

    // 位於第一句演唱時間內
    expect(findKaraokePreviewLyric(SAMPLE_LINES, 12.5, 0)).toEqual({
      text: '第一句歌詞',
      tag: null,
    });

    // 第一句結束（15s）到第二句開始（22s）之間 → 間奏提示下一句
    expect(findKaraokePreviewLyric(SAMPLE_LINES, 18, 0)).toEqual({
      text: '第二句歌詞',
      tag: '間奏',
    });

    // 字幕偏移 +2 秒（字幕提早 2 秒）：歌曲 8 秒時有效時間為 10 秒，已進入第一句
    expect(findKaraokePreviewLyric(SAMPLE_LINES, 8, 2)).toEqual({
      text: '第一句歌詞',
      tag: null,
    });

    // 字幕偏移 -2 秒（字幕延後 2 秒）：歌曲 11 秒時有效時間為 9 秒，仍在第一句之前（前奏）
    expect(findKaraokePreviewLyric(SAMPLE_LINES, 11, -2)).toEqual({
      text: '第一句歌詞',
      tag: '前奏',
    });

    expect(findKaraokePreviewLyric([], 5, 0)).toBeNull();
  });

  it('(c) 計算每行歌詞起點刻度比例（含字幕偏移與範圍過濾）', () => {
    expect(computeKaraokeLyricTicks(SAMPLE_LINES, 100, 0)).toEqual([0.1, 0.22]);
    // 偏移 +2 秒（提早 2 秒出現）：刻度位置落在 8s 與 20s
    expect(computeKaraokeLyricTicks(SAMPLE_LINES, 100, 2)).toEqual([0.08, 0.2]);
    // 偏移 +15 秒時，第一行 10 - 15 = -5 < 0 會被過濾
    expect(computeKaraokeLyricTicks(SAMPLE_LINES, 100, 15)).toEqual([0.07]);
    expect(computeKaraokeLyricTicks(SAMPLE_LINES, 0, 0)).toEqual([]);
  });
});
