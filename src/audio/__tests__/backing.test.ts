import { describe, expect, it } from 'vitest';
import { BackingPlayer } from '../dsp/backing';

function makeSinePcm(
  sampleRate: number,
  frames: number,
  freqL = 220,
  freqR = 330,
): Int16Array {
  const pcm = new Int16Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    pcm[i * 2] = Math.round(
      Math.sin((2 * Math.PI * freqL * i) / sampleRate) * 16000,
    );
    pcm[i * 2 + 1] = Math.round(
      Math.sin((2 * Math.PI * freqR * i) / sampleRate) * 16000,
    );
  }
  return pcm;
}

describe('BackingPlayer（練唱伴奏音檔 DSP）', () => {
  const SR = 48000;

  it('rate=1、pitch=1 時輸出等於原始樣本（逐點）', () => {
    const totalFrames = SR * 2;
    const pcm = makeSinePcm(SR, totalFrames);
    const player = new BackingPlayer(SR);
    player.load(pcm, totalFrames);
    player.setMap(
      [{ startFrame: 0, endFrame: totalFrames, srcStartFrame: 0 }],
      1,
      1,
    );

    const block = 4096;
    const outL = new Float32Array(block);
    const outR = new Float32Array(block);
    player.render(outL, outR, 0, block, 0);

    // 前 20ms (960 frames) 為淡入，之後應逐點等於原始 Int16 / 32768
    const fadeFrames = Math.round(SR * 0.02);
    expect(outL[0]).toBe(0);
    for (let i = fadeFrames; i < block; i++) {
      expect(outL[i]).toBeCloseTo(pcm[i * 2]! / 32768, 6);
      expect(outR[i]).toBeCloseTo(pcm[i * 2 + 1]! / 32768, 6);
    }
  });

  it('段落外（例如預備拍或結尾後）輸出 0', () => {
    const pcm = makeSinePcm(SR, SR);
    const player = new BackingPlayer(SR);
    player.load(pcm, SR);
    player.setMap(
      [{ startFrame: 2000, endFrame: 4000, srcStartFrame: 0 }],
      1,
      1,
    );

    const outL = new Float32Array(1000);
    const outR = new Float32Array(1000);
    // 預備拍區間 [0, 1000)
    player.render(outL, outR, 0, 1000, 0);
    expect(outL.every((v) => v === 0)).toBe(true);
    expect(outR.every((v) => v === 0)).toBe(true);

    // 段落結束後 [4000, 5000)
    outL.fill(0);
    outR.fill(0);
    player.render(outL, outR, 0, 1000, 4000);
    expect(outL.every((v) => v === 0)).toBe(true);
    expect(outR.every((v) => v === 0)).toBe(true);
  });

  it('seek 後來源位置正確對齊', () => {
    const totalFrames = SR * 3;
    const pcm = makeSinePcm(SR, totalFrames);
    const player = new BackingPlayer(SR);
    player.load(pcm, totalFrames);
    // 播放區間從 frame 1000 開始，對應來源 frame 5000
    player.setMap(
      [{ startFrame: 1000, endFrame: 1000 + SR * 2, srcStartFrame: 5000 }],
      1,
      1,
    );

    // 先播一段
    const warmupL = new Float32Array(2048);
    const warmupR = new Float32Array(2048);
    player.render(warmupL, warmupR, 0, 2048, 1000);

    // seek 到 playback frame 20000（對應來源 5000 + 19000 = 24000）
    const seekPlaybackFrame = 20000;
    const block = 2048;
    const outL = new Float32Array(block);
    const outR = new Float32Array(block);
    player.render(outL, outR, 0, block, seekPlaybackFrame);

    const fadeFrames = Math.round(SR * 0.02);
    for (let i = fadeFrames; i < block; i++) {
      const expectedSrc = 5000 + (seekPlaybackFrame + i - 1000);
      expect(outL[i]).toBeCloseTo(pcm[expectedSrc * 2]! / 32768, 6);
      expect(outR[i]).toBeCloseTo(pcm[expectedSrc * 2 + 1]! / 32768, 6);
    }
  });

  it('rate=1.5 時處理 1 秒播放時間後來源位置前進約 1.5 秒（±1 grain）', () => {
    const totalFrames = SR * 3;
    const pcm = makeSinePcm(SR, totalFrames);
    const player = new BackingPlayer(SR);
    player.load(pcm, totalFrames);
    player.setMap(
      [{ startFrame: 0, endFrame: SR * 2, srcStartFrame: 0 }],
      1.5,
      1,
    );

    const hop = Math.round(SR * 0.024);
    const block = 128;
    const outL = new Float32Array(block);
    const outR = new Float32Array(block);

    let frame = 0;
    while (frame < SR) {
      const n = Math.min(block, SR - frame);
      outL.fill(0);
      outR.fill(0);
      player.render(outL, outR, 0, n, frame);
      frame += n;
    }

    const expectedSrc = SR * 1.5;
    expect(Math.abs(player.currentSourceFrame - expectedSrc)).toBeLessThanOrEqual(
      hop,
    );
  });
});
