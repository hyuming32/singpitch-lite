import { describe, expect, it } from 'vitest';
import {
  analyzeNotes,
  analyzeShadowNotes,
  summarize,
  summarizeShadowPass,
  type PitchFrame,
  type ShadowNoteResult,
} from '../analysis';
import { midiToHz } from '../notes';

function makeFrames(
  start: number,
  end: number,
  step: number,
  fn: (t: number) => { hz: number; db: number },
): PitchFrame[] {
  const frames: PitchFrame[] = [];
  for (let t = start; t < end - 1e-9; t += step) {
    const { hz, db } = fn(t);
    frames.push({ t: Number(t.toFixed(4)), hz, db });
  }
  return frames;
}

describe('analyzeNotes', () => {
  it('判斷音準（ok）、偏高（+30 cents）、偏低（-25 cents）', () => {
    const targets = [
      { start: 0, dur: 0.5, midi: 69 },
      { start: 0.5, dur: 0.5, midi: 69 },
      { start: 1.0, dur: 0.5, midi: 69 },
    ];
    const frames = [
      ...makeFrames(0, 0.5, 0.01, () => ({ hz: midiToHz(69), db: -20 })),
      ...makeFrames(0.5, 1.0, 0.01, () => ({ hz: midiToHz(69.3), db: -20 })),
      ...makeFrames(1.0, 1.5, 0.01, () => ({ hz: midiToHz(68.75), db: -20 })),
    ];
    const res = analyzeNotes(targets, frames);
    expect(res[0]!.direction).toBe('ok');
    expect(res[0]!.medianCents).toBeCloseTo(0, 1);
    expect(res[0]!.coverage).toBeCloseTo(1, 5);

    expect(res[1]!.direction).toBe('high');
    expect(res[1]!.medianCents).toBeCloseTo(30, 1);

    expect(res[2]!.direction).toBe('low');
    expect(res[2]!.medianCents).toBeCloseTo(-25, 1);
  });

  it('偵測晚 0.1 秒起音、完全無聲與有聲但無音高', () => {
    const targets = [
      { start: 0, dur: 0.5, midi: 60 },
      { start: 0.5, dur: 0.5, midi: 62 },
      { start: 1.0, dur: 0.5, midi: 64 },
    ];
    const frames = [
      ...makeFrames(0, 0.1, 0.01, () => ({ hz: 0, db: -60 })),
      ...makeFrames(0.1, 0.5, 0.01, () => ({ hz: midiToHz(60), db: -20 })),
      ...makeFrames(0.5, 1.0, 0.01, () => ({ hz: 0, db: -70 })),
      ...makeFrames(1.0, 1.5, 0.01, () => ({ hz: 0, db: -20 })),
    ];
    const res = analyzeNotes(targets, frames);
    expect(res[0]!.onset).toBeCloseTo(0.1, 3);
    expect(res[0]!.direction).toBe('ok');
    expect(res[0]!.sung).toBe(true);

    // 完全無聲：coverage 為 null、sung 為 false
    expect(res[1]!.medianCents).toBeNull();
    expect(res[1]!.direction).toBeNull();
    expect(res[1]!.coverage).toBeNull();
    expect(res[1]!.sung).toBe(false);
    expect(res[1]!.onset).toBeNull();

    // 有聲但量不到音高（hz=0, db=-20）：coverage 為 0、sung 為 true
    expect(res[2]!.medianCents).toBeNull();
    expect(res[2]!.direction).toBeNull();
    expect(res[2]!.coverage).toBe(0);
    expect(res[2]!.sung).toBe(true);
    expect(res[2]!.onset).toBeNull();
  });

  it('滑音線性內插與延遲（latency）補償', () => {
    const targets = [{ start: 1.0, dur: 1.0, midi: 60, endMidi: 72 }];
    const latency = 0.05;
    // 幀時間故意延後 0.05 秒，補償後應完全對齊線性滑音
    const frames = makeFrames(1.0 + latency, 2.0 + latency, 0.01, (t) => {
      const tAdj = t - latency;
      const ratio = Math.max(0, Math.min(1, (tAdj - 1.0) / 1.0));
      return { hz: midiToHz(60 + 12 * ratio), db: -18 };
    });

    const res = analyzeNotes(targets, frames, { latency });
    expect(res[0]!.direction).toBe('ok');
    expect(res[0]!.medianCents!).toBeCloseTo(0, 1);
    expect(res[0]!.onset).toBeCloseTo(0, 2);
  });

  it('summarize 彙整並忽略 null', () => {
    const summary = summarize([
      { index: 0, medianCents: 2, direction: 'ok', coverage: 1, sung: true, onset: 0.02 },
      { index: 1, medianCents: -25, direction: 'low', coverage: 0.8, sung: true, onset: 0.06 },
      { index: 2, medianCents: null, direction: null, coverage: null, sung: false, onset: null },
    ]);
    expect(summary.coverage).toBeCloseTo(0.9, 5);
    expect(summary.medianOnset).toBeCloseTo(0.04, 5);
    expect(summary.okRatio).toBeCloseTo(0.5, 5);
    expect(summary.sungRatio).toBeCloseTo(2 / 3, 5);
  });
});

describe('analyzeShadowNotes 與 summarizeShadowPass', () => {
  it('判斷 準（±25 cents）／偏高／偏低／未唱，並略過 120 ms 起音', () => {
    const targets = [
      { start: 0, dur: 1.0, midi: 60 },
      { start: 1.0, dur: 1.0, midi: 60 },
      { start: 2.0, dur: 1.0, midi: 60 },
      { start: 3.0, dur: 1.0, midi: 60 },
    ];
    const frames: PitchFrame[] = [
      // 第 1 音前 100ms 故意嚴重走音，應被 120ms skipHead 略過，後面準確
      ...makeFrames(0, 0.1, 0.02, () => ({ hz: midiToHz(65), db: -20 })),
      ...makeFrames(0.14, 1.0, 0.02, () => ({ hz: midiToHz(60.15), db: -20 })),
      // 第 2 音偏高 +38 cents
      ...makeFrames(1.15, 2.0, 0.02, () => ({ hz: midiToHz(60.38), db: -20 })),
      // 第 3 音偏低 -42 cents
      ...makeFrames(2.15, 3.0, 0.02, () => ({ hz: midiToHz(59.58), db: -20 })),
      // 第 4 音只有 2 幀有聲（< 3）→ 未唱
      ...makeFrames(3.2, 3.24, 0.02, () => ({ hz: midiToHz(60), db: -20 })),
    ];

    const res = analyzeShadowNotes(targets, frames);
    expect(res[0]).toEqual({
      status: 'ok',
      medianCents: 15,
      isOctaveError: false,
      badgeText: '✓',
    });
    expect(res[1]).toEqual({
      status: 'high',
      medianCents: 38,
      isOctaveError: false,
      badgeText: '↑+38',
      uncertain: true,
    });
    expect(res[2]).toEqual({
      status: 'low',
      medianCents: -42,
      isOctaveError: false,
      badgeText: '↓−42',
      uncertain: true,
    });
    expect(res[3]).toEqual({
      status: 'unsung',
      medianCents: null,
      isOctaveError: false,
      badgeText: '—',
    });
  });

  it('八度唱錯不判準、8va 顯示位移不影響判斷、排除節拍器 60ms 與延遲補償', () => {
    // 實際目標音高 C3 (48)，8va 顯示為 C4 (60)，displayTranspose = 12
    const targets = [
      { start: 0, dur: 1.0, midi: 60 },
      { start: 1.0, dur: 1.0, midi: 60 },
    ];
    const latency = 0.05;
    const frames: PitchFrame[] = [
      // 第 1 音：實際唱 C3 (48)，應判準；在節拍器點 t=0.50 後 0~50ms 內塞入干擾音高，應被排除
      ...makeFrames(0.15 + latency, 0.5 + latency, 0.02, () => ({
        hz: midiToHz(48),
        db: -20,
      })),
      ...makeFrames(0.5 + latency, 0.55 + latency, 0.01, () => ({
        hz: midiToHz(55),
        db: -20,
      })),
      ...makeFrames(0.57 + latency, 1.0 + latency, 0.02, () => ({
        hz: midiToHz(48),
        db: -20,
      })),
      // 第 2 音：低八度唱成 C2 (36)（比實際目標 C3 低 1200 cents）→ 不可判準
      ...makeFrames(1.15 + latency, 2.0 + latency, 0.02, () => ({
        hz: midiToHz(36),
        db: -20,
      })),
    ];

    const res = analyzeShadowNotes(targets, frames, {
      displayTranspose: 12,
      latency,
      clickTimes: [0.5],
      metroExcludeSec: 0.06,
    });

    expect(res[0]!.status).toBe('ok');
    expect(res[0]!.medianCents).toBe(0);
    expect(res[1]!.status).toBe('low');
    expect(res[1]!.medianCents).toBe(-1200);
    expect(res[1]!.isOctaveError).toBe(true);
    expect(res[1]!.badgeText).toBe('低八度');
  });

  const target = { start: 0, dur: 1, midi: 69 };
  const hop = 512 / 48000;

  function analyzeCents(cents: readonly number[]) {
    const frames = cents.map((value, i) => ({
      t: 0.15 + i * hop,
      hz: midiToHz(target.midi + value / 100),
      db: -20,
    }));
    return analyzeShadowNotes([target], frames)[0]!;
  }

  it('排除偏高起音，讓原本全窗中位數偏高的音判為準', () => {
    const cents = [60, 60, 60, 60, 0, 0, 0, 0, 0, 60];
    // 全窗中間兩值為 0 和 60，舊中位數為 30 cents。
    expect(analyzeCents(cents)).toMatchObject({ status: 'ok', medianCents: 0 });
  });

  it('排除尾端滑音，保留中段的音準與信心', () => {
    expect(analyzeCents([0, 0, 0, 0, 0, 0, 0, 0, -80, -160])).toEqual(
      analyzeCents(Array(10).fill(0)),
    );
  });

  it('以 48 kHz 實際幀間隔將每端修剪上限換算為八幀', () => {
    const note = Array(60).fill(0);
    note.fill(300, 0, 8);
    expect(analyzeCents(note).uncertain).toBeUndefined();
    note[8] = 300;
    expect(analyzeCents(note)).toMatchObject({ status: 'ok', uncertain: true });
  });

  it.each([
    [24, 'ok'], [25, 'ok'], [26, 'high'],
    [-24, 'ok'], [-25, 'ok'], [-26, 'low'],
  ])('以未取整的穩定中位數判斷 %s cents 為 %s', (cents, status) => {
    expect(analyzeCents(Array(5).fill(cents))).toMatchObject({ status, medianCents: cents });
  });

  it.each([34, -34, 35, -35])('以 35 cents 為偏差不確定門檻（%s）', (cents) => {
    expect(analyzeCents(Array(5).fill(cents)).uncertain).toBe(
      Math.abs(cents) >= 35 ? true : undefined,
    );
  });

  it.each([29, 30])('以 30 cents 為標準差不確定門檻（%s）', (deviation) => {
    const result = analyzeCents([0, -deviation, deviation, -deviation, deviation, 0]);
    expect(result.status).toBe('ok');
    expect(result.uncertain).toBe(deviation >= 30 ? true : undefined);
  });

  it('有效幀少於五幀時使用全窗中位數', () => {
    expect(analyzeCents([80, 80, 0, 0])).toMatchObject({ status: 'high', medianCents: 40 });
    expect(analyzeCents([80, 0]).status).toBe('unsung');
  });

  it.each([[49, 'ok'], [51, 'high']])('滑音目標維持全窗中位數與 ±50 cents（%s）', (offset, status) => {
    const glide = { ...target, endMidi: 74 };
    const frames = Array.from({ length: 10 }, (_, i) => {
      const t = 0.15 + i * hop;
      const cents = i < 2 || i >= 7 ? offset * 2 : 0;
      return { t, hz: midiToHz(glide.midi + 5 * t + cents / 100), db: -20 };
    });
    const result = analyzeShadowNotes([glide], frames)[0]!;
    expect(result).toMatchObject({ status, medianCents: offset });
    expect(result.uncertain).toBeUndefined();
  });

  it('高八度仍顯示原徽章，即使結果帶有不確定標記', () => {
    expect(analyzeCents(Array(5).fill(1200))).toMatchObject({
      status: 'high',
      medianCents: 1200,
      isOctaveError: true,
      badgeText: '高八度',
      uncertain: true,
    });
  });

  it('summarizeShadowPass 彙整文字數字正確且無分數／等第', () => {
    const items: ShadowNoteResult[] = [
      ...Array.from({ length: 8 }, () => ({
        status: 'ok' as const,
        medianCents: 5,
        isOctaveError: false,
        badgeText: '✓',
      })),
      { status: 'high', medianCents: 40, isOctaveError: false, badgeText: '↑+40' },
      { status: 'high', medianCents: 40, isOctaveError: false, badgeText: '↑+40' },
    ];
    const summary = summarizeShadowPass(items);
    expect(summary.okCount).toBe(8);
    expect(summary.totalCount).toBe(10);
    expect(summary.highCount).toBe(2);
    expect(summary.meanCents).toBe(12);
    expect(summary.text).toBe('本遍 8／10 音準 · 平均偏差 +12 cents · 2 個偏高');
  });

  it('analyzeShadowNotes 套用 sungOctaveShift 與 displayTranspose 疊加判斷', () => {
    // 目標 A4 (69)，使用者唱 A3 (220 Hz)
    const targets = [{ start: 0, dur: 1.0, midi: 69 }];
    const frames: PitchFrame[] = makeFrames(0.15, 0.95, 0.02, () => ({
      hz: 220,
      db: -20,
    }));

    const shiftedRes = analyzeShadowNotes(targets, frames, {
      sungOctaveShift: 12,
    });
    expect(shiftedRes[0]!.status).toBe('ok');
    expect(shiftedRes[0]!.medianCents).toBe(0);

    const unshiftedRes = analyzeShadowNotes(targets, frames, {
      sungOctaveShift: 0,
    });
    expect(unshiftedRes[0]!.status).toBe('low');
    expect(unshiftedRes[0]!.isOctaveError).toBe(true);
    expect(unshiftedRes[0]!.badgeText).toBe('低八度');

    // 男聲＋高音譜 8va（displayTranspose: 12）＋ sungOctaveShift: 12 疊加：
    // 原音 A4 (69) 譜上顯示為 A5 (81)，使用者唱 A3 (220 Hz) → 應判定命中
    const stackedTargets = [{ start: 0, dur: 1.0, midi: 81 }];
    const stackedRes = analyzeShadowNotes(stackedTargets, frames, {
      displayTranspose: 12,
      sungOctaveShift: 12,
    });
    expect(stackedRes[0]!.status).toBe('ok');
    expect(stackedRes[0]!.medianCents).toBe(0);
  });

  it('seekStartSec 落在某音中間時排除該音計分，s == noteStart 與後續完整音照常計分', () => {
    const targets = [
      { start: 0.0, dur: 1.0, midi: 69 },
      { start: 1.0, dur: 1.0, midi: 69 },
    ];
    const frames: PitchFrame[] = [
      ...makeFrames(0.15, 0.95, 0.02, () => ({ hz: 440, db: -20 })),
      ...makeFrames(1.15, 1.95, 0.02, () => ({ hz: 440, db: -20 })),
    ];

    // 起播點 0.37 落在第 0 音 [0, 1.0) 中間 → 第 0 音不計分，第 1 音照常計分
    const resMid = analyzeNotes(targets, frames, { seekStartSec: 0.37 });
    expect(resMid[0]!.direction).toBeNull();
    expect(resMid[0]!.medianCents).toBeNull();
    expect(resMid[0]!.sung).toBe(false);
    expect(resMid[1]!.direction).toBe('ok');
    expect(resMid[1]!.sung).toBe(true);

    const shadowMid = analyzeShadowNotes(targets, frames, { seekStartSec: 0.37 });
    expect(shadowMid[0]!.status).toBe('unsung');
    expect(shadowMid[0]!.medianCents).toBeNull();
    expect(shadowMid[1]!.status).toBe('ok');

    // 起播點剛好等於 noteStart (0.0) → 不排除
    const resExact = analyzeNotes(targets, frames, { seekStartSec: 0.0 });
    expect(resExact[0]!.direction).toBe('ok');
    expect(resExact[1]!.direction).toBe('ok');
  });
});
