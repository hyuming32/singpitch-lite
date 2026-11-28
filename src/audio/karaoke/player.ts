/// <reference types="vite/client" />
import karaokeWorkletUrl from './karaoke.worklet.ts?worker&url';
import type {
  KaraokeWorkletInMessage,
  KaraokeWorkletOutMessage,
  SongMode,
  TrackKey,
} from './karaoke.worklet';

export type { SongMode, TrackKey };
export type TrackKind = TrackKey;
export type LoadProgressCallback = (
  track: TrackKind,
  done: number,
  total: number,
) => void;

const FADE_MS = 40;
const LOAD_TIMEOUT_MS = 20000;

export interface ExtrapolatedTimeParams {
  playing: boolean;
  position: number;
  positionAt: number;
  currentTime: number;
  sampleRate: number;
  rate: number;
  duration: number;
  latency?: number;
}

/** 計算目前播放秒數（播放中依 AudioContext.currentTime 與 rate 外插，暫停時固定） */
export function computeExtrapolatedTime(
  params: ExtrapolatedTimeParams,
): number {
  const {
    playing,
    position,
    positionAt,
    currentTime,
    sampleRate,
    rate,
    duration,
    latency = 0,
  } = params;
  if (sampleRate <= 0 || duration <= 0) return 0;
  const extrapolated = playing
    ? position +
      Math.max(0, currentTime - positionAt - latency) * sampleRate * rate
    : position;
  return Math.max(0, Math.min(duration, extrapolated / sampleRate));
}

function toInt16(buffer: AudioBuffer): Int16Array {
  const frames = buffer.length;
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  const pcm = new Int16Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    pcm[i * 2] = Math.max(-32768, Math.min(32767, Math.round((left[i] ?? 0) * 32767)));
    pcm[i * 2 + 1] = Math.max(
      -32768,
      Math.min(32767, Math.round((right[i] ?? 0) * 32767)),
    );
  }
  return pcm;
}

export interface KaraokePlayerDeps {
  createWorkletNode?: (
    ctx: AudioContext,
    name: string,
    options: AudioWorkletNodeOptions,
  ) => AudioWorkletNode;
  workletUrl?: string;
}

export class KaraokePlayer {
  private ctx: AudioContext;
  private node: AudioWorkletNode | null = null;
  private position = 0;
  private positionAt = 0;
  private rate = 1;
  private finished = false;
  private master = 1;
  private playing = false;
  private totalFrames = 0;
  private mode: SongMode = 'stems';
  private vocal = 0;
  private music = 1;
  private trackGain = { vocal: 1, music: 1, original: 1 };
  private memory = 0;
  private loadMs = 0;
  private underruns = 0;
  private closed = false;
  private readonly sharedContext?: AudioContext;
  private readonly single: boolean;
  private readonly deps: KaraokePlayerDeps;

  constructor(
    sharedContext?: AudioContext,
    single = false,
    deps: KaraokePlayerDeps = {},
  ) {
    this.sharedContext = sharedContext;
    this.single = single;
    this.deps = deps;
    this.ctx =
      sharedContext ?? new AudioContext({ latencyHint: 'playback' });
  }

  get audioDiagnostics() {
    return {
      sampleRate: this.ctx.sampleRate,
      baseLatency: this.ctx.baseLatency,
      outputLatency: this.ctx.outputLatency,
      underruns: this.underruns,
    };
  }

  async init(): Promise<void> {
    if (this.closed) {
      throw new Error('播放器已關閉');
    }
    if (this.node) return;
    if (
      typeof this.ctx.audioWorklet === 'undefined' ||
      (typeof AudioWorkletNode === 'undefined' && !this.deps.createWorkletNode)
    ) {
      throw new Error(
        '此瀏覽器不支援 AudioWorklet，請用 https 開啟或更新瀏覽器',
      );
    }

    const url = this.deps.workletUrl ?? karaokeWorkletUrl;
    await this.ctx.audioWorklet.addModule(url);

    const nodeOptions: AudioWorkletNodeOptions = {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { single: this.single },
    };
    const node = this.deps.createWorkletNode
      ? this.deps.createWorkletNode(this.ctx, 'karaoke-mixer', nodeOptions)
      : new AudioWorkletNode(this.ctx, 'karaoke-mixer', nodeOptions);

    node.connect(this.ctx.destination);
    node.port.onmessage = (e: MessageEvent<KaraokeWorkletOutMessage>) => {
      const m = e.data;
      if (!m || typeof m !== 'object') return;
      if ('underruns' in m && typeof m.underruns === 'number') {
        this.underruns = m.underruns;
      }
      if (m.type === 'position') {
        this.position = m.frame;
        this.rate = m.rate ?? this.rate;
        this.positionAt = this.ctx.currentTime;
        if (m.ended) {
          this.finished = true;
          this.playing = false;
          this.position = this.totalFrames;
        }
      } else if (m.type === 'seeked') {
        this.position = m.frame;
        this.rate = m.rate ?? this.rate;
        this.positionAt = this.ctx.currentTime;
      }
    };
    this.node = node;
  }

  async load(
    kind: TrackKind,
    data: ArrayBuffer,
    onProgress?: LoadProgressCallback,
  ): Promise<void> {
    if (!this.node) await this.init();
    const start = performance.now();
    let decoded: AudioBuffer;
    try {
      // decodeAudioData 會依此 AudioContext 的 sampleRate 重新取樣。
      decoded = await this.ctx.decodeAudioData(data);
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      if (name === 'QuotaExceededError' || name === 'OutOfMemoryError') {
        throw new Error(
          '記憶體不足，無法解碼這首歌。請關閉其他 App 後重試。',
        );
      }
      if (this.single) {
        throw new Error('此格式不支援，請轉成 AAC 或 MP3');
      }
      const label =
        kind === 'music' ? '伴奏' : kind === 'vocal' ? '人聲' : '原曲';
      throw new Error(`無法解碼${label}音檔，請確認是 MP3 音訊。`);
    }

    const frames = decoded.length;
    if (this.totalFrames && frames !== this.totalFrames) {
      throw new Error(
        '三軌取樣長度不一致，無法保持精準同步，請重新匯出歌曲包。',
      );
    }
    this.totalFrames = frames;
    const pcm = toInt16(decoded);
    decoded = null!;
    this.memory += pcm.byteLength;

    const port = this.node!.port;
    await new Promise<void>((resolve, reject) => {
      const handler = (e: MessageEvent<KaraokeWorkletOutMessage>) => {
        if (e.data?.type !== 'loaded' || e.data.track !== kind) return;
        clearTimeout(timeout);
        port.removeEventListener('message', handler);
        resolve();
      };
      const timeout = setTimeout(() => {
        port.removeEventListener('message', handler);
        reject(new Error('載入音軌逾時，請重新載入歌曲。'));
      }, LOAD_TIMEOUT_MS);
      port.addEventListener('message', handler);
      const msg: KaraokeWorkletInMessage = {
        type: 'load',
        track: kind,
        buffer: pcm.buffer as ArrayBuffer,
        frames,
      };
      port.postMessage(msg, [pcm.buffer]);
    });

    this.loadMs += performance.now() - start;
    onProgress?.(kind, 1, 1);
  }

  get ended(): boolean {
    return this.finished;
  }

  get duration(): number {
    return this.ctx.sampleRate > 0 ? this.totalFrames / this.ctx.sampleRate : 0;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get time(): number {
    const latency = this.ctx.outputLatency ?? this.ctx.baseLatency ?? 0;
    return computeExtrapolatedTime({
      playing: this.playing,
      position: this.position,
      positionAt: this.positionAt,
      currentTime: this.ctx.currentTime,
      sampleRate: this.ctx.sampleRate,
      rate: this.rate,
      duration: this.duration,
      latency,
    });
  }

  get estimatedMemoryBytes(): number {
    return this.memory;
  }

  get loadTimeMs(): number {
    return this.loadMs;
  }

  get rawFrame(): number {
    return Math.round(this.time * this.ctx.sampleRate);
  }

  async play(resume = true): Promise<void> {
    if (!this.node) return;
    if (resume) await this.ctx.resume();
    if (this.playing) return;
    if (this.finished) this.seek(0);
    this.playing = true;
    this.positionAt = this.ctx.currentTime;
    this.post({ type: 'play' });
  }

  pause(): void {
    if (!this.playing) return;
    const frame = Math.round(this.time * this.ctx.sampleRate);
    this.playing = false;
    this.position = frame;
    this.positionAt = this.ctx.currentTime;
    this.post({ type: 'pause', fade: FADE_MS });
  }

  seek(seconds: number): void {
    this.finished = false;
    const frame = Math.max(
      0,
      Math.min(this.totalFrames, Math.round(seconds * this.ctx.sampleRate)),
    );
    this.position = frame;
    this.positionAt = this.ctx.currentTime;
    this.post({ type: 'seek', frame, fade: FADE_MS });
  }

  setTrackGains(gains: {
    vocal: number;
    music: number;
    original: number;
  }): void {
    this.trackGain = { ...gains };
    this.postMix();
  }

  setMode(mode: SongMode): void {
    this.mode = mode;
    this.postMix();
  }

  setVolumes(vocal: number, music: number): void {
    this.vocal = Math.max(0, Math.min(1, vocal));
    this.music = Math.max(0, Math.min(1, music));
    this.postMix();
  }

  setPractice(semitones: number, rate: number): void {
    this.post({
      type: 'practice',
      pitch: 2 ** (semitones / 12),
      rate,
    });
  }

  setMaster(value: number): void {
    this.master = Math.max(0, Math.min(1, value));
    this.postMix();
  }

  private post(msg: KaraokeWorkletInMessage): void {
    this.node?.port.postMessage(msg);
  }

  private postMix(): void {
    this.post({
      type: 'mix',
      mode: this.single ? 'original' : this.mode,
      vocal: this.master * this.vocal * this.trackGain.vocal,
      music: this.master * this.music * this.trackGain.music,
      original: this.master * this.trackGain.original,
      fade: FADE_MS,
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.playing = false;
    this.finished = false;
    this.position = 0;
    this.totalFrames = 0;
    this.memory = 0;
    try {
      this.node?.port.postMessage({ type: 'clear' } satisfies KaraokeWorkletInMessage);
    } catch {
      // 忽略已關閉 port
    }
    try {
      this.node?.disconnect();
    } catch {
      // 忽略已斷線節點
    }
    try {
      this.node?.port.close();
    } catch {
      // 忽略已關閉 port
    }
    this.node = null;
    try {
      if (!this.sharedContext && this.ctx.state !== 'closed') {
        await this.ctx.close();
      }
    } catch {
      // 忽略 AudioContext 關閉錯誤
    }
  }
}
