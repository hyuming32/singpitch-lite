import { describe, expect, it, vi } from 'vitest';
import {
  applyPendingSeekToEngine,
  createMidiPreserveSeek,
} from '../practice/PracticePage';

describe('MIDI 練唱移調與設定變更保留播放進度', () => {
  it('播放中移調會記錄原秒數與 resumePlay=true，並在重新 load 後呼叫 engine.seek(原秒數) 與 engine.play()', () => {
    const pending = createMidiPreserveSeek(14.25, true);
    expect(pending).toEqual({ sec: 14.25, resumePlay: true });

    const seek = vi.fn();
    const play = vi.fn();
    const clamped = applyPendingSeekToEngine(pending!, 40, { seek, play });

    expect(clamped).toBe(14.25);
    expect(seek).toHaveBeenCalledTimes(1);
    expect(seek).toHaveBeenCalledWith(14.25);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('暫停且進度 > 0 時移調只 seek 到原秒數，不自動 play；在 0 秒且未播放時不建立 pendingSeek', () => {
    const paused = createMidiPreserveSeek(8.5, false);
    expect(paused).toEqual({ sec: 8.5, resumePlay: false });

    const seek = vi.fn();
    const play = vi.fn();
    applyPendingSeekToEngine(paused!, 40, { seek, play });
    expect(seek).toHaveBeenCalledWith(8.5);
    expect(play).not.toHaveBeenCalled();

    expect(createMidiPreserveSeek(0, false)).toBeNull();
  });
});
