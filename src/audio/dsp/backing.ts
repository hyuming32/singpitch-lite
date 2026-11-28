export interface BackingSegmentFrames {
  startFrame: number;
  endFrame: number;
  srcStartFrame: number;
}

const INV_32768 = 1 / 32768;

/**
 * 練唱引擎用的伴奏音檔播放器（Int16 交錯立體聲 PCM）。
 * 變速＋移調的 grain 對齊演算法照搬自 karaoke.worklet.ts。
 */
export class BackingPlayer {
  private readonly hop: number;
  private readonly fadeFrames: number;
  private readonly alignRadius: number;

  private pcm: Int16Array | null = null;
  private totalPcmFrames = 0;
  private segments: BackingSegmentFrames[] = [];

  private rate = 1;
  private pitch = 1;
  private nextRate = 1;
  private nextPitch = 1;

  private phase = 0;
  private previous = 0;
  private previousPitch = 1;
  private current = 0;
  private grainsReady = false;

  private activeSegIndex = -1;
  private expectedNextFrame = -1;
  private fadePos = 0;

  constructor(sampleRate: number) {
    this.hop = Math.max(1, Math.round(sampleRate * 0.024));
    this.fadeFrames = Math.max(1, Math.round(sampleRate * 0.02));
    this.alignRadius = Math.max(1, Math.round(sampleRate * 0.008));
  }

  /** 載入 Int16 交錯立體聲 PCM */
  load(pcm: Int16Array, frames: number): void {
    this.pcm = pcm;
    this.totalPcmFrames = frames;
    this.reset();
  }

  /** 釋放伴奏 PCM 與段落對照 */
  clear(): void {
    this.pcm = null;
    this.totalPcmFrames = 0;
    this.segments = [];
    this.reset();
  }

  /** 設定段落對照表、播放速率與移調倍率 */
  setMap(segments: BackingSegmentFrames[], rate: number, pitch: number): void {
    this.segments = segments;
    this.rate = rate;
    this.pitch = pitch;
    this.nextRate = rate;
    this.nextPitch = pitch;
    this.reset();
  }

  /** 重設 grain 與淡入狀態（段落切換、seek、暫停→播放時呼叫） */
  reset(): void {
    this.phase = 0;
    this.previous = 0;
    this.previousPitch = this.nextPitch;
    this.current = 0;
    this.grainsReady = false;
    this.activeSegIndex = -1;
    this.expectedNextFrame = -1;
    this.fadePos = 0;
  }

  get hasAudio(): boolean {
    return this.pcm !== null && this.totalPcmFrames > 0;
  }

  /** 取得目前最新 grain 的來源位置（供測試驗證） */
  get currentSourceFrame(): number {
    return this.current + this.phase * this.pitch;
  }

  private sample(position: number, channel: number): number {
    const pcm = this.pcm;
    if (!pcm || position < 0 || position >= this.totalPcmFrames) return 0;
    const frame = Math.floor(position);
    const index = frame * 2 + channel;
    const next = Math.min(this.totalPcmFrames - 1, frame + 1) * 2 + channel;
    const curVal = pcm[index] ?? 0;
    const nextVal = pcm[next] ?? 0;
    return curVal + (nextVal - curVal) * (position - frame);
  }

  // 照搬自 karaoke.worklet.ts：將新 grain 對齊至既有 grain，使用左聲道作為參考。
  private align(start: number, previous: number): number {
    if (
      !this.pcm ||
      start < 0 ||
      start + 2 * this.hop >= this.totalPcmFrames
    ) {
      return start;
    }
    const radius = this.alignRadius;
    let best = start;
    let bestScore = -Infinity;
    for (let shift = -radius; shift <= radius; shift += 8) {
      let dot = 0;
      let aa = 0;
      let bb = 0;
      for (let j = 0; j < this.hop; j += 32) {
        const a = this.sample(previous + j * this.pitch, 0);
        const b = this.sample(start + shift + j * this.pitch, 0);
        dot += a * b;
        aa += a * a;
        bb += b * b;
      }
      if (aa * bb === 0) continue;
      const score =
        dot / Math.sqrt(aa * bb) - (0.04 * Math.abs(shift)) / radius;
      if (score > bestScore) {
        bestScore = score;
        best = start + shift;
      }
    }
    return best;
  }

  private findSegmentIndex(frame: number): number {
    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i]!;
      if (frame >= seg.startFrame && frame < seg.endFrame) {
        return i;
      }
    }
    return -1;
  }

  /**
   * 渲染一個區塊至立體聲緩衝區 outL / outR（從 offset 開始共 count 個 frames）。
   * startPlaybackFrame 為該區塊起始時的 state.frame。
   */
  render(
    outL: Float32Array,
    outR: Float32Array,
    offset: number,
    count: number,
    startPlaybackFrame: number,
  ): void {
    if (!this.pcm || this.totalPcmFrames <= 0 || this.segments.length === 0) {
      return;
    }

    for (let i = 0; i < count; i++) {
      const frame = startPlaybackFrame + i;
      const segIdx = this.findSegmentIndex(frame);
      if (segIdx < 0) {
        if (this.activeSegIndex >= 0) {
          this.reset();
        }
        continue;
      }

      const seg = this.segments[segIdx]!;
      if (segIdx !== this.activeSegIndex || frame !== this.expectedNextFrame) {
        this.grainsReady = false;
        this.phase = 0;
        this.fadePos = 0;
        this.activeSegIndex = segIdx;
      }
      this.expectedNextFrame = frame + 1;

      const srcPos = seg.srcStartFrame + (frame - seg.startFrame) * this.rate;

      if (!this.grainsReady || this.phase === 0) {
        this.rate = this.nextRate;
        if (!this.grainsReady) {
          this.previous = srcPos - this.hop * this.nextPitch;
          this.previousPitch = this.nextPitch;
          this.grainsReady = true;
        } else {
          this.previous = this.current;
          this.previousPitch = this.pitch;
        }
        this.pitch = this.nextPitch;
        this.current =
          this.rate === 1 && this.pitch === 1
            ? srcPos
            : this.align(
                srcPos,
                this.previous + this.hop * this.previousPitch,
              );
      }

      const direct =
        this.rate === 1 &&
        this.pitch === 1 &&
        this.previousPitch === 1 &&
        this.previous + this.hop === this.current;
      const blend = direct ? 1 : this.phase / this.hop;
      const currentPos = this.current + this.phase * this.pitch;
      const previousPos =
        this.previous + (this.phase + this.hop) * this.previousPitch;

      const fadeIn =
        this.fadePos < this.fadeFrames ? this.fadePos / this.fadeFrames : 1;
      const remaining = seg.endFrame - frame;
      const fadeOut =
        remaining < this.fadeFrames
          ? Math.max(0, remaining / this.fadeFrames)
          : 1;
      const env = Math.min(fadeIn, fadeOut);
      if (this.fadePos < this.fadeFrames) {
        this.fadePos++;
      }

      const sampleL =
        (this.sample(currentPos, 0) * blend +
          (direct ? 0 : this.sample(previousPos, 0) * (1 - blend))) *
        INV_32768 *
        env;
      const sampleR =
        (this.sample(currentPos, 1) * blend +
          (direct ? 0 : this.sample(previousPos, 1) * (1 - blend))) *
        INV_32768 *
        env;

      outL[offset + i] = outL[offset + i]! + sampleL;
      outR[offset + i] = outR[offset + i]! + sampleR;

      this.phase = (this.phase + 1) % this.hop;
    }
  }
}
