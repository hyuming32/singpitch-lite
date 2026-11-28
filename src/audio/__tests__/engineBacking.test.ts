import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../engine';

function setupFakeAudioGlobals(opts?: {
  sampleRate?: number;
  decodeError?: Error;
  leftSamples?: number[];
  rightSamples?: number[];
}) {
  const sampleRate = opts?.sampleRate ?? 48000;
  const postMessage = vi.fn();
  const fakeNode = {
    port: {
      onmessage: null as ((e: MessageEvent) => void) | null,
      postMessage,
    },
    connect: vi.fn(),
    disconnect: vi.fn(),
  };

  const left = new Float32Array(opts?.leftSamples ?? [0.5, -0.5, 1, -1]);
  const right = opts?.rightSamples
    ? new Float32Array(opts.rightSamples)
    : left;
  const numberOfChannels = opts?.rightSamples ? 2 : 1;

  const decodeAudioData = vi.fn(async () => {
    if (opts?.decodeError) {
      throw opts.decodeError;
    }
    return {
      length: left.length,
      numberOfChannels,
      getChannelData: (ch: number) => (ch === 0 ? left : right),
    } as unknown as AudioBuffer;
  });

  const fakeCtx = {
    sampleRate,
    state: 'running',
    audioWorklet: { addModule: vi.fn(async () => {}) },
    destination: {},
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    decodeAudioData,
  };

  vi.stubGlobal(
    'AudioContext',
    vi.fn(function () {
      return fakeCtx;
    }),
  );
  vi.stubGlobal(
    'AudioWorkletNode',
    vi.fn(function () {
      return fakeNode;
    }),
  );

  return { postMessage, decodeAudioData, fakeCtx };
}

describe('AudioEngine backing 伴奏音檔管理', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loadBacking 會用 ctx.decodeAudioData 解碼、轉 Int16 交錯立體聲並 transfer', async () => {
    const { postMessage } = setupFakeAudioGlobals({
      leftSamples: [0.5, -0.5],
      rightSamples: [0.25, -1.0],
    });
    const engine = new AudioEngine();
    const bytes = await engine.loadBacking(new ArrayBuffer(16));

    // 2 frames × 2 channels × 2 bytes = 8 bytes
    expect(bytes).toBe(8);
    expect(postMessage).toHaveBeenCalledTimes(1);
    const [msg, transfer] = postMessage.mock.calls[0]!;
    expect(msg.type).toBe('backingLoad');
    expect(msg.frames).toBe(2);
    expect(msg.pcm).toBeInstanceOf(ArrayBuffer);
    expect(transfer).toEqual([msg.pcm]);

    const pcm = new Int16Array(msg.pcm);
    expect(Array.from(pcm)).toEqual([
      Math.round(0.5 * 32767),
      Math.round(0.25 * 32767),
      Math.round(-0.5 * 32767),
      -32767,
    ]);
  });

  it('clearBacking 會送出 backingClear 訊息', async () => {
    const { postMessage } = setupFakeAudioGlobals();
    const engine = new AudioEngine();
    await engine.init();
    engine.clearBacking();

    expect(postMessage).toHaveBeenCalledWith({ type: 'backingClear' });
  });

  it('setBackingMap 會將秒數轉為取樣 frame 並計算 rate 與 pitch', async () => {
    const { postMessage } = setupFakeAudioGlobals({ sampleRate: 48000 });
    const engine = new AudioEngine();
    await engine.init();

    engine.setBackingMap(
      [{ start: 1, dur: 2, songStart: 4 }],
      1.5,
      2,
    );

    expect(postMessage).toHaveBeenCalledWith({
      type: 'backingMap',
      segments: [
        {
          startFrame: 48000,
          endFrame: 144000,
          srcStartFrame: 192000,
        },
      ],
      rate: 1.5,
      pitch: Math.pow(2, 2 / 12),
    });
  });

  it('解碼失敗時拋出繁體中文錯誤訊息（記憶體不足／無法解碼）', async () => {
    setupFakeAudioGlobals({
      decodeError: new DOMException('OOM', 'QuotaExceededError'),
    });
    const engine1 = new AudioEngine();
    await expect(engine1.loadBacking(new ArrayBuffer(8))).rejects.toThrow(
      /記憶體不足/,
    );

    vi.unstubAllGlobals();
    setupFakeAudioGlobals({
      decodeError: new Error('bad mp3'),
    });
    const engine2 = new AudioEngine();
    await expect(engine2.loadBacking(new ArrayBuffer(8))).rejects.toThrow(
      /無法解碼伴奏音檔/,
    );
  });
});
