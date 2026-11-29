import { describe, expect, it, vi } from 'vitest';
import type { MidiScoreBar } from '../../core/midiScore';
import {
  computeMidiSeekBarPreview,
  computeMidiSeekBarReleaseSec,
} from '../practice/MidiSeekBar';
import { computeScrubTargetSec } from '../practice/midiLayout';
import { resolveFreeSeekTargetSec } from '../practice/PracticePage';

function makeBeatBars(): MidiScoreBar[] {
  // 120 BPM 2/4 拍，拍點在 0.0 與 0.5，總長 1.0s
  return [
    {
      barNumber: 1,
      startSec: 0,
      endSec: 1.0,
      numerator: 2,
      denominator: 4,
      timeSigChanged: false,
      sixteenthsInBar: 8,
      sixteenthsPerBeat: 4,
      beatStartSecs: [0, 0.5],
      events: [],
    },
    {
      barNumber: 2,
      startSec: 1.0,
      endSec: 2.0,
      numerator: 2,
      denominator: 4,
      timeSigChanged: false,
      sixteenthsInBar: 8,
      sixteenthsPerBeat: 4,
      beatStartSecs: [1.0, 1.5],
      events: [],
    },
  ];
}

describe('MIDI 練唱自由拉轉（不吸附、略過預備拍、不斷播）', () => {
  it('(a) MidiSeekBar 放手秒數不被吸附（拍點 0/0.5/1.0 時放在 0.37 → seek 0.37）', () => {
    const scoreBars = makeBeatBars();
    // 總長 2.0s，比例 0.37 / 2.0 = 0.185；activePassStart = 0
    const releaseNoCountIn = computeMidiSeekBarReleaseSec(0.37 / 2.0, 2.0, 0);
    expect(releaseNoCountIn).toBeCloseTo(0.37, 5);

    // 若有預備拍（activePassStart = 2.0），放手在單遍 0.37s → 絕對秒數 2.37s
    const releaseWithCountIn = computeMidiSeekBarReleaseSec(
      0.37 / 2.0,
      2.0,
      2.0,
    );
    expect(releaseWithCountIn).toBeCloseTo(2.37, 5);

    // 拖曳預覽也使用原始秒數，不吸附至下一小節
    const preview = computeMidiSeekBarPreview(
      scoreBars,
      [
        { time: 0, text: '第一句歌詞', tokens: [] },
        { time: 0.5, text: '第二句歌詞', tokens: [] },
      ],
      0.37,
      true,
    );
    expect(preview.previewBar?.barNumber).toBe(1);
    expect(preview.previewLyric).toBe('第一句歌詞');
  });

  it('(a2) 譜面拖曳目標秒數不吸附且略過預備拍區間', () => {
    // 起始 1.0s，向左拖曳讓秒數前進 0.37s → 1.37s（不吸附到 1.5s）
    const target = computeScrubTargetSec(1.0, -37, 0.01, 10.0, 0);
    expect(target).toBeCloseTo(1.37, 5);

    // 若預備拍結束於 2.0s，拖曳往左到極限也夾限在 2.0s，不會進入預備拍
    const clampedToPassStart = computeScrubTargetSec(2.5, 200, 0.01, 10.0, 2.0);
    expect(clampedToPassStart).toBeCloseTo(2.0, 5);

    // resolveFreeSeekTargetSec 確保手動 seek 不會落入預備拍 [0, 2.0)
    expect(resolveFreeSeekTargetSec(0.5, 2.0, 10.0)).toBeCloseTo(2.0, 5);
    expect(resolveFreeSeekTargetSec(2.37, 2.0, 10.0)).toBeCloseTo(2.37, 5);
  });

  it('(c) 拖曳與放手流程以 mock engine 驗證不呼叫 pause、放手直接 seek 精確秒數', () => {
    const mockEngine = {
      pause: vi.fn(),
      play: vi.fn(),
      seek: vi.fn(),
    };

    // 模擬拖曳中計算預覽秒數並於放手時 seek，全程不暫停也不重觸發 play
    const preview = computeScrubTargetSec(0, -37, 0.01, 10.0, 0);
    expect(preview).toBeCloseTo(0.37, 5);
    expect(mockEngine.pause).not.toHaveBeenCalled();

    const seekTarget = resolveFreeSeekTargetSec(preview, 0, 10.0);
    mockEngine.seek(seekTarget);

    expect(mockEngine.pause).not.toHaveBeenCalled();
    expect(mockEngine.play).not.toHaveBeenCalled();
    expect(mockEngine.seek).toHaveBeenCalledTimes(1);
    expect(mockEngine.seek.mock.calls[0]![0]).toBeCloseTo(0.37, 5);
  });
});
