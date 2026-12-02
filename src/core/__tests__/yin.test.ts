import { describe, expect, it } from 'vitest';
import fixtures from './fixtures/yin_fixtures.json';
import { YIN } from '../yin.ts';

type SineSpec = { kind: 'sine'; f: number; a: number; frames: number };
type HarmSpec = {
  kind: 'harm';
  f: number;
  amps: number[];
  a: number;
  frames: number;
};
type GlideSpec = {
  kind: 'glide';
  f0: number;
  f1: number;
  N: number;
  a: number;
  frames: number;
};
type SeqPart = {
  kind: 'sine';
  f: number;
  a: number;
  from_: number;
  to: number;
};
type SeqSpec = { kind: 'seq'; parts: SeqPart[] };
type OnsetSpec = {
  kind: 'onset';
  f: number;
  a: number;
  zeros: number;
  frames: number;
};
type YinSpec = SineSpec | HarmSpec | GlideSpec | SeqSpec | OnsetSpec;

/** 依照 fixture 規格產生第 k 幀測試音訊 */
function synthesizeFrame(
  spec: YinSpec,
  k: number,
  frameSize: number,
  hop: number,
  rate: number,
): Float64Array {
  const buf = new Float64Array(frameSize);
  const twoPiOverRate = (2 * Math.PI) / rate;

  if (spec.kind === 'sine') {
    for (let i = 0; i < frameSize; i++) {
      const n = k * hop + i;
      buf[i] = spec.a * Math.sin(twoPiOverRate * spec.f * n);
    }
  } else if (spec.kind === 'harm') {
    const ampSum = spec.amps.reduce((acc, v) => acc + v, 0);
    for (let i = 0; i < frameSize; i++) {
      const n = k * hop + i;
      let val = 0;
      for (let h = 0; h < spec.amps.length; h++) {
        val +=
          spec.amps[h]! * Math.sin(twoPiOverRate * spec.f * (h + 1) * n);
      }
      buf[i] = (spec.a * val) / ampSum;
    }
  } else if (spec.kind === 'glide') {
    const slope = (spec.f1 - spec.f0) / (2 * spec.N);
    for (let i = 0; i < frameSize; i++) {
      const n = k * hop + i;
      buf[i] = spec.a * Math.sin(twoPiOverRate * (spec.f0 * n + slope * n * n));
    }
  } else if (spec.kind === 'seq') {
    const part = spec.parts.find((p) => k >= p.from_ && k < p.to);
    if (part) {
      for (let i = 0; i < frameSize; i++) {
        const n = k * hop + i;
        buf[i] = part.a * Math.sin(twoPiOverRate * part.f * n);
      }
    }
  } else if (spec.kind === 'onset') {
    for (let i = spec.zeros; i < frameSize; i++) {
      const n = k * hop + i;
      buf[i] = spec.a * Math.sin(twoPiOverRate * spec.f * n);
    }
  }
  return buf;
}

describe('YIN 音高偵測器', () => {
  const { rate, frame, hop, yin: cases } = fixtures;

  describe.each([
    { mode: '0.3.3 預設', options: undefined },
    { mode: 'Lite 舊行為', options: { antiAlias: false, firstPowerRatio: 0.05, threshold: 0.15 } },
  ])('$mode', ({ options }) => {
    it.each(cases)('fixture: $name', (c) => {
      const detector = new YIN(options);
      const spec = c.spec as YinSpec;
      const expected = c.expected as [number, number][];

      for (let k = 0; k < expected.length; k++) {
        const samples = synthesizeFrame(spec, k, frame, hop, rate);
        const [hz, db] = detector.detect(samples, rate);
        const [expHz, expDb] = expected[k]!;

        if (expHz === 0) {
          expect(hz).toBe(0);
        } else {
          expect(hz).toBeGreaterThan(0);
          const centsDiff = Math.abs(1200 * Math.log2(hz / expHz));
          expect(centsDiff).toBeLessThan(0.5);
        }
        expect(Math.abs(db - expDb)).toBeLessThan(0.01);
      }
    });
  });

  function detectAfterOnset(detector: YIN, samples: Float64Array): number {
    expect(detector.detect(samples, rate)[0]).toBe(0);
    return detector.detect(samples, rate)[0];
  }

  it('預設啟用雙極低通，關閉時與手動方塊平均相同', () => {
    const samples = synthesizeFrame({ kind: 'sine', f: 1046.5, a: 0.3, frames: 2 }, 0, frame, hop, rate);
    const averaged = Float64Array.from({ length: frame / 2 }, (_, i) =>
      (samples[i * 2]! + samples[i * 2 + 1]!) / 2,
    );
    const downsampled = new YIN();
    downsampled.detect(averaged, rate / 2);
    const legacyHz = downsampled.detect(averaged, rate / 2)[0];
    const defaultHz = detectAfterOnset(new YIN(), samples);

    expect(legacyHz).toBeGreaterThan(0);
    expect(detectAfterOnset(new YIN({ antiAlias: false }), samples)).toBe(legacyHz);
    expect(defaultHz).toBe(detectAfterOnset(new YIN({ antiAlias: true }), samples));
    expect(defaultHz).not.toBe(legacyHz);
  });

  it('起音預設能量比 0.02 可接受較輕的前半窗，0.05 則擋下', () => {
    // 窗尾增大振幅，使前半窗的相對能量介於兩個門檻之間。
    const samples = Float64Array.from({ length: frame }, (_, i) =>
      (i < 2944 ? 0.05 : 0.5) * Math.sin(2 * Math.PI * 375 * i / rate),
    );
    const defaultHz = detectAfterOnset(new YIN(), samples);

    expect(Math.abs(1200 * Math.log2(defaultHz / 375))).toBeLessThan(0.5);
    expect(defaultHz).toBe(detectAfterOnset(new YIN({ firstPowerRatio: 0.02 }), samples));
    expect(detectAfterOnset(new YIN({ firstPowerRatio: 0.05 }), samples)).toBe(0);
  });

  it('預設門檻 0.18 接受 0.15 會略過的第一個週期低谷', () => {
    const samples = Float64Array.from({ length: frame }, (_, i) => {
      const phase = 2 * Math.PI * 220 * i / rate;
      return 0.3 * (Math.sin(2 * phase) + 0.3 * Math.sin(phase));
    });
    const defaultHz = detectAfterOnset(new YIN(), samples);
    const lowerThresholdHz = detectAfterOnset(new YIN({ threshold: 0.15 }), samples);

    expect(defaultHz).toBe(detectAfterOnset(new YIN({ threshold: 0.18 }), samples));
    expect(defaultHz).toBeGreaterThan(400);
    expect(Math.abs(1200 * Math.log2(lowerThresholdHz / 220))).toBeLessThan(0.5);
  });
});
