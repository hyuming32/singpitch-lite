// AudioWorklet 全域型別宣告（不依賴額外套件）
declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}
declare function registerProcessor(
  name: string,
  processorCtor: new (options?: { processorOptions?: { single?: boolean } }) => AudioWorkletProcessor,
): void;

export type TrackKey = 'vocal' | 'music' | 'original';
export type SongMode = 'stems' | 'original';

interface TrackData {
  pcm: Int16Array;
  frames: number;
}

interface PendingSeek {
  frame: number;
  wasPlaying: boolean;
}

type TrackRecord = Record<TrackKey, number>;

export type KaraokeWorkletInMessage =
  | { type: 'load'; track: TrackKey; buffer: ArrayBuffer; frames: number }
  | { type: 'mix'; mode: SongMode; vocal: number; music: number; original?: number; fade?: number }
  | { type: 'play' }
  | { type: 'pause'; fade?: number }
  | { type: 'seek'; frame: number; fade?: number }
  | { type: 'practice'; rate: number; pitch: number }
  | { type: 'clear' };

export type KaraokeWorkletOutMessage =
  | { type: 'loaded'; track: TrackKey }
  | { type: 'position' | 'seeked'; frame: number; rate: number; ended: boolean; underruns: number };

const TRACK_KEYS: readonly TrackKey[] = ['vocal', 'music', 'original'];

class KaraokeMixer extends AudioWorkletProcessor {
  private single: boolean;
  private tracks: Partial<Record<TrackKey, TrackData>> = {};
  private frames = 0;
  private playing = false;
  private gain: TrackRecord = { vocal: 0, music: 0, original: 0 };
  private target: TrackRecord = { vocal: 0, music: 0, original: 0 };
  private step: TrackRecord = { vocal: 0, music: 0, original: 0 };
  private resumeGoals: TrackRecord = { vocal: 0, music: 0, original: 0 };
  private pauseAfterFade = false;
  private pendingSeek: PendingSeek | null = null;
  private report = 0;
  private underruns = 0;
  private nextRenderFrame = -1;
  private wasRendering = false;
  private status: {
    type: 'position' | 'seeked';
    frame: number;
    rate: number;
    ended: boolean;
    underruns: number;
  } = { type: 'position', frame: 0, rate: 1, ended: false, underruns: 0 };
  private rate = 1;
  private pitch = 1;
  private nextRate = 1;
  private nextPitch = 1;
  private hop: number;
  private phase = 0;
  private previous = 0;
  private previousPitch = 1;
  private current = 0;
  private grainsReady = false;

  constructor(options?: { processorOptions?: { single?: boolean } }) {
    super();
    this.single = options?.processorOptions?.single === true;
    this.hop = Math.round(sampleRate * 0.024);
    this.port.onmessage = (e: MessageEvent<KaraokeWorkletInMessage>) => {
      this.command(e.data);
    };
  }

  private command(m: KaraokeWorkletInMessage): void {
    if (m.type === 'load') {
      this.tracks[m.track] = { pcm: new Int16Array(m.buffer), frames: m.frames };
      this.port.postMessage({ type: 'loaded', track: m.track });
    } else if (m.type === 'mix') {
      const goals: TrackRecord =
        m.mode === 'original'
          ? { vocal: 0, music: 0, original: m.original ?? 1 }
          : { vocal: m.vocal, music: m.music, original: 0 };
      this.resumeGoals = { ...goals };
      if (this.playing && !this.pauseAfterFade && !this.pendingSeek) {
        this.ramp(goals, m.fade || 40);
      }
    } else if (m.type === 'play') {
      this.nextRenderFrame = -1;
      this.pauseAfterFade = false;
      if (this.pendingSeek) {
        this.pendingSeek.wasPlaying = true;
      } else {
        this.playing = true;
        this.ramp(this.resumeGoals, 40);
      }
    } else if (m.type === 'pause') {
      if (this.pendingSeek) {
        this.pendingSeek.wasPlaying = false;
      }
      this.pauseAfterFade = true;
      this.ramp({ vocal: 0, music: 0, original: 0 }, m.fade || 40);
    } else if (m.type === 'seek') {
      this.pendingSeek = {
        frame: m.frame,
        wasPlaying:
          !this.pauseAfterFade && (this.pendingSeek?.wasPlaying ?? this.playing),
      };
      this.ramp({ vocal: 0, music: 0, original: 0 }, m.fade || 40);
    } else if (m.type === 'practice') {
      this.nextRate = m.rate;
      this.nextPitch = m.pitch;
    } else if (m.type === 'clear') {
      this.playing = false;
      this.tracks = {};
      this.frames = 0;
    }
  }

  private ramp(goals: TrackRecord, ms: number): void {
    const count = Math.max(1, Math.round((sampleRate * ms) / 1000));
    for (let trackIndex = 0; trackIndex < TRACK_KEYS.length; trackIndex++) {
      const k = TRACK_KEYS[trackIndex]!;
      this.target[k] = goals[k];
      this.step[k] = (goals[k] - this.gain[k]) / count;
    }
  }

  private sample(track: TrackData, position: number, channel: number): number {
    if (position < 0 || position >= track.frames) return 0;
    const frame = Math.floor(position);
    const index = frame * 2 + channel;
    const next = Math.min(track.frames - 1, frame + 1) * 2 + channel;
    const curVal = track.pcm[index] ?? 0;
    const nextVal = track.pcm[next] ?? 0;
    return curVal + (nextVal - curVal) * (position - frame);
  }

  // 將新 grain 對齊至既有 grain，使用單一參考軌確保各分軌與左右聲道保持鎖定同步。
  private align(reference: TrackData | undefined, start: number, previous: number): number {
    if (!reference || start < 0 || start + 2 * this.hop >= reference.frames) {
      return start;
    }
    const radius = Math.round(sampleRate * 0.008);
    let best = start;
    let bestScore = -Infinity;
    for (let shift = -radius; shift <= radius; shift += 8) {
      let dot = 0;
      let aa = 0;
      let bb = 0;
      for (let j = 0; j < this.hop; j += 32) {
        const a = this.sample(reference, previous + j * this.pitch, 0);
        const b = this.sample(reference, start + shift + j * this.pitch, 0);
        dot += a * b;
        aa += a * a;
        bb += b * b;
      }
      if (aa * bb === 0) continue;
      const score = dot / Math.sqrt(aa * bb) - (0.04 * Math.abs(shift)) / radius;
      if (score > bestScore) {
        bestScore = score;
        best = start + shift;
      }
    }
    return best;
  }

  private sendPosition(type: 'position' | 'seeked' = 'position', ended = false): void {
    const status = this.status;
    status.type = type;
    status.frame = this.frames;
    status.rate = this.rate;
    status.ended = ended;
    status.underruns = this.underruns;
    this.port.postMessage(status);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || out.length < 2) {
      if (this.playing) this.underruns++;
      return true;
    }
    const l = out[0]!;
    const r = out[1]!;
    const v = this.tracks.vocal;
    const m = this.tracks.music;
    const o = this.tracks.original;
    const missing = this.playing && (!o || (!this.single && (!v || !m)));
    if (
      missing ||
      (this.playing &&
        this.wasRendering &&
        this.nextRenderFrame >= 0 &&
        currentFrame > this.nextRenderFrame)
    ) {
      this.underruns++;
    }
    this.nextRenderFrame = currentFrame + l.length;
    this.wasRendering = this.playing;
    const end = Math.min(
      v?.frames ?? Infinity,
      m?.frames ?? Infinity,
      o?.frames ?? Infinity,
    );
    for (let i = 0; i < l.length; i++) {
      for (let trackIndex = 0; trackIndex < TRACK_KEYS.length; trackIndex++) {
        const k = TRACK_KEYS[trackIndex]!;
        const d = this.target[k] - this.gain[k];
        if (Math.abs(d) < Math.abs(this.step[k])) {
          this.gain[k] = this.target[k];
        } else {
          this.gain[k] += this.step[k];
        }
      }
      l[i] = 0;
      r[i] = 0;
      if (this.playing && !missing) {
        if (this.frames >= end) {
          this.playing = false;
          if (!this.pendingSeek && !this.pauseAfterFade) {
            this.sendPosition('position', true);
          }
        } else {
          let a = 0;
          let b = 0;
          if (!this.grainsReady || this.phase === 0) {
            this.rate = this.nextRate;
            if (!this.grainsReady) {
              this.previous = this.frames - this.hop * this.nextPitch;
              this.previousPitch = this.nextPitch;
              this.grainsReady = true;
            } else {
              this.previous = this.current;
              this.previousPitch = this.pitch;
            }
            this.pitch = this.nextPitch;
            const reference =
              this.target.original > 0 ? o : this.target.music > 0 ? m : v;
            this.current =
              this.rate === 1 && this.pitch === 1
                ? this.frames
                : this.align(
                    reference,
                    this.frames,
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
          for (let trackIndex = 0; trackIndex < TRACK_KEYS.length; trackIndex++) {
            const key = TRACK_KEYS[trackIndex]!;
            const track = this.tracks[key];
            if (!track || this.gain[key] === 0) continue;
            const gain = this.gain[key] / 32768;
            a +=
              (this.sample(track, currentPos, 0) * blend +
                (direct ? 0 : this.sample(track, previousPos, 0) * (1 - blend))) *
              gain;
            b +=
              (this.sample(track, currentPos, 1) * blend +
                (direct ? 0 : this.sample(track, previousPos, 1) * (1 - blend))) *
              gain;
          }
          this.phase = (this.phase + 1) % this.hop;
          l[i] = Math.max(-1, Math.min(1, a));
          r[i] = Math.max(-1, Math.min(1, b));
          this.frames += this.rate;
        }
      }
      if (
        this.gain.vocal === 0 &&
        this.gain.music === 0 &&
        this.gain.original === 0 &&
        this.pendingSeek
      ) {
        const s = this.pendingSeek;
        this.pendingSeek = null;
        this.frames = s.frame;
        this.phase = 0;
        this.grainsReady = false;
        this.playing = s.wasPlaying;
        this.pauseAfterFade = false;
        if (this.playing) this.ramp(this.resumeGoals, 40);
        this.sendPosition('seeked');
      }
      if (
        this.pauseAfterFade &&
        this.gain.vocal === 0 &&
        this.gain.music === 0 &&
        this.gain.original === 0
      ) {
        this.playing = false;
        this.pauseAfterFade = false;
        this.sendPosition();
      }
    }
    this.report += l.length;
    if (this.report >= 2048) {
      this.report = 0;
      this.sendPosition();
    }
    return true;
  }
}

registerProcessor('karaoke-mixer', KaraokeMixer);
