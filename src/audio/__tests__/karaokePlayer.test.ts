import { describe, expect, it, vi } from 'vitest';
import {
  computeExtrapolatedTime,
  KaraokePlayer,
} from '../karaoke/player';

function createFakeAudioEnv(sampleRate = 48000) {
  const closedMock = vi.fn(async () => {});
  const addModuleMock = vi.fn(async () => {});
  const listeners = new Set<(e: MessageEvent) => void>();

  const port = {
    onmessage: null as ((e: MessageEvent) => void) | null,
    addEventListener: (_type: string, fn: (e: MessageEvent) => void) => {
      listeners.add(fn);
    },
    removeEventListener: (_type: string, fn: (e: MessageEvent) => void) => {
      listeners.delete(fn);
    },
    postMessage: vi.fn((msg: { type: string; track?: string }) => {
      if (msg.type === 'load' && msg.track) {
        const ev = { data: { type: 'loaded', track: msg.track } } as MessageEvent;
        for (const fn of [...listeners]) fn(ev);
      }
    }),
    close: vi.fn(),
  };

  const fakeNode = {
    port,
    connect: vi.fn(),
    disconnect: vi.fn(),
  } as unknown as AudioWorkletNode;

  const fakeCtx = {
    sampleRate,
    baseLatency: 0.01,
    outputLatency: 0.02,
    currentTime: 0,
    state: 'running',
    audioWorklet: { addModule: addModuleMock },
    destination: {},
    resume: vi.fn(async () => {}),
    close: closedMock,
    decodeAudioData: vi.fn(async (buf: ArrayBuffer) => {
      const view = new Int32Array(buf);
      const length = view[0] ?? 48000;
      const ch = new Float32Array(length);
      return {
        length,
        numberOfChannels: 2,
        getChannelData: () => ch,
      } as unknown as AudioBuffer;
    }),
  } as unknown as AudioContext;

  return { fakeCtx, fakeNode, port, closedMock };
}

function makeBufWithLength(frames: number): ArrayBuffer {
  const buf = new ArrayBuffer(4);
  new Int32Array(buf)[0] = frames;
  return buf;
}

describe('KaraokePlayer 與時間外插', () => {
  it('computeExtrapolatedTime 播放中依 currentTime 與 rate 推算，暫停時固定', () => {
    const playingTime = computeExtrapolatedTime({
      playing: true,
      position: 48000, // 1s
      positionAt: 10,
      currentTime: 12,
      sampleRate: 48000,
      rate: 1.5,
      duration: 60,
      latency: 0,
    });
    // 1s + (12 - 10) * 1.5 = 4s
    expect(playingTime).toBeCloseTo(4);

    const pausedTime = computeExtrapolatedTime({
      playing: false,
      position: 48000,
      positionAt: 10,
      currentTime: 25,
      sampleRate: 48000,
      rate: 1.5,
      duration: 60,
      latency: 0,
    });
    expect(pausedTime).toBeCloseTo(1);
  });

  it('三軌長度不一致會報錯', async () => {
    const { fakeCtx, fakeNode } = createFakeAudioEnv();
    const player = new KaraokePlayer(fakeCtx, false, {
      createWorkletNode: () => fakeNode,
      workletUrl: 'fake://worklet.js',
    });

    await player.load('vocal', makeBufWithLength(48000));
    await expect(
      player.load('music', makeBufWithLength(48123)),
    ).rejects.toThrow('三軌取樣長度不一致');

    await player.close();
  });

  it('close 後清空記憶體與播放狀態', async () => {
    const { fakeCtx, fakeNode, port } = createFakeAudioEnv();
    const player = new KaraokePlayer(fakeCtx, false, {
      createWorkletNode: () => fakeNode,
      workletUrl: 'fake://worklet.js',
    });

    await player.load('vocal', makeBufWithLength(48000));
    expect(player.estimatedMemoryBytes).toBe(48000 * 2 * 2);
    expect(player.duration).toBe(1);

    await player.play();
    expect(player.isPlaying).toBe(true);

    await player.close();
    expect(player.estimatedMemoryBytes).toBe(0);
    expect(player.isPlaying).toBe(false);
    expect(player.duration).toBe(0);
    expect(port.postMessage).toHaveBeenCalledWith({ type: 'clear' });
  });
});
