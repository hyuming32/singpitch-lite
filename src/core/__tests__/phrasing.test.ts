import { describe, expect, it } from 'vitest';
import { buildExercise, splitRestByBar } from '../exercise';
import { BUILTIN_PATTERNS, meterInfo, parseJianpu } from '../patterns';

const find = (id: string) => BUILTIN_PATTERNS.find((p) => p.id === id)!;
const base = { startTonic: 60, low: 40, high: 90, bpm: 60, phrasing: true } as const;

describe('簡譜節奏語法', () => {
  it('_ 為 8 分、__ 為 16 分、. 為附點、v 換氣、| 小節線', () => {
    const ev = parseJianpu("1_ 2__ 3. | 5 v 1'_. 0_").events;
    expect(ev.map((e) => e.beats)).toEqual([0.5, 0.25, 1.5, 1, 0.75, 0.5]);
    expect(ev[2]!.barAfter).toBe(true);
    expect(ev[3]!.breathAfter).toBe(true);
    expect(ev[5]!.semitone).toBeNull();
  });

  it('舊語法不變：單獨的 . 仍是跳音', () => {
    const p = parseJianpu('1 2 3 .');
    expect(p.staccato).toBe(true);
    expect(p.events.map((e) => e.beats)).toEqual([1, 1, 1]);
  });

  it('教材圖案每小節拍數正確', () => {
    for (const p of BUILTIN_PATTERNS.filter((x) => x.tip)) {
      const { barQ } = meterInfo(p.meter);
      let sum = 0;
      let bar = 0;
      for (const e of parseJianpu(p.jianpu).events) {
        sum += e.beats;
        if (e.barAfter) {
          expect(sum, `${p.id} 第 ${bar + 1} 小節`).toBeCloseTo(
            bar === 0 && p.pickup ? p.pickup : barQ,
          );
          sum = 0;
          bar++;
        }
      }
      expect(sum, `${p.id} 最後一小節`).toBeCloseTo(barQ);
    }
  });
});

describe('樂句化節奏', () => {
  it('9 音圖案補成 3 小節：最後一音延長到小節尾前一拍', () => {
    const ex = buildExercise(find('five-tone-updown'), { ...base, cadence: 'off', countInBeats: 4 });
    const last = ex.notes[ex.notes.length - 1]!;
    expect(last.start - ex.keys[0]!.notesStart).toBeCloseTo(8);
    expect(last.dur).toBeCloseTo(3);
    expect(ex.keys[0]!.end - ex.keys[0]!.notesStart).toBeCloseTo(12);
  });

  it('每個調的第一個音都落在有重音的節拍器拍點', () => {
    for (const cadence of ['off', 'direct', 'leading', 'single'] as const) {
      for (const id of ['five-tone-updown', 'ladder-three-four', 'ladder-dotted-pickup', 'etude-scale-triplets-68']) {
        const p = find(id);
        const q = 1 / meterInfo(p.meter).clickQ;
        const ex = buildExercise(p, { ...base, cadence, countInBeats: 4, tonicList: [60, 61, 62] });
        const accents = [...ex.clicks, ...(ex.metroClicks ?? [])].filter((c) => c.accent).map((c) => c.t);
        for (const k of ex.keys) {
          const downbeat = k.notesStart + (p.pickup ?? 0) * q;
          expect(accents.some((t) => Math.abs(t - downbeat) < 1e-6), `${id} ${cadence} key ${k.index}`).toBe(true);
        }
      }
    }
  });

  it('換調小節：舊 I、空、新 I、空，下一拍開唱；第一個調的和弦小節兼預備拍', () => {
    const ex = buildExercise(find('etude-five-note-eighths'), {
      ...base,
      cadence: 'direct',
      countInBeats: 4,
      tonicList: [60, 61],
    });
    const cad = ex.chords.filter((c) => c.role === 'cadence');
    expect(cad.map((c) => [c.start, c.dur, c.name])).toEqual([
      [0, 1, 'C'],
      [2, 1, 'C'],
      [12, 1, 'C'],
      [14, 1, 'D♭'],
    ]);
    expect(ex.keys.map((k) => k.notesStart)).toEqual([4, 16]);
    expect(ex.clicks.map((c) => c.accent)).toEqual([true, false, false, false]);
  });

  it('5/7 導音：舊 I、空、新調 V/7、空', () => {
    const ex = buildExercise(find('etude-five-note-eighths'), {
      ...base,
      cadence: 'leading',
      countInBeats: 4,
      tonicList: [60, 62],
    });
    const cad = ex.chords.filter((c) => c.role === 'cadence');
    expect(cad.map((c) => [c.start, c.roman])).toEqual([
      [0, 'I'],
      [2, 'V/7'],
      [12, 'I'],
      [14, 'V/7'],
    ]);
    expect(cad[3]!.midis).toEqual(cad[1]!.midis!.map((m) => m + 2));
  });

  it('換氣記號讓前一個四分音符唱短半拍', () => {
    const ex = buildExercise(find('etude-scale-triplets-44'), { ...base, cadence: 'off', countInBeats: 0 });
    expect(ex.notes[2]!.dur).toBeCloseTo(0.5);
    expect(ex.notes[3]!.start - ex.notes[2]!.start).toBeCloseTo(1);
  });

  it('6/8 一小節兩下節拍器，重音在每小節第一下', () => {
    const ex = buildExercise(find('etude-scale-triplets-68'), { ...base, cadence: 'off', countInBeats: 4 });
    expect(ex.clicks.map((c) => c.accent)).toEqual([true, false, true, false]);
    expect(ex.metroClicks!.slice(0, 4).map((c) => c.accent)).toEqual([true, false, true, false]);
  });

  it('所有內建圖案都能建立樂句化練習', () => {
    for (const p of BUILTIN_PATTERNS) {
      for (const mode of ['follow', 'shadow', 'listen-then-sing'] as const) {
        expect(() => buildExercise(p, { ...base, mode, startTonic: 55 })).not.toThrow();
      }
    }
  });

  it('休止符照小節拆開：句尾換氣拍、二分休止、整小節休止', () => {
    const at = (id: string) =>
      buildExercise(find(id), { ...base, cadence: 'off', countInBeats: 0, tonicList: [60] })
        .rests!.map((r) => [r.start, r.beats]);
    expect(at('five-tone-updown')).toEqual([[11, 1]]);
    expect(at('etude-major-intervals')).toEqual([[14, 2], [30, 2]]);
    expect(at('etude-scale-warmup')).toEqual([[16, 4]]);
    expect(at('ladder-fourths')).toEqual([[7, 1], [14, 2], [23, 1]]);
  });

  it('splitRestByBar 不跨小節、二分休止只在小節前後半', () => {
    expect(splitRestByBar(1, 3, 4)).toEqual([[1, 1], [2, 2]]);
    expect(splitRestByBar(3, 2, 4)).toEqual([[3, 1], [0, 1]]);
    expect(splitRestByBar(0, 4, 4)).toEqual([[0, 4]]);
    expect(splitRestByBar(2.5, 0.5, 3)).toEqual([[2.5, 0.5]]);
  });

  it('未開 phrasing 時維持舊版時間表', () => {
    const ex = buildExercise(find('five-tone-updown'), { startTonic: 60, low: 40, high: 90, bpm: 60 });
    expect(ex.total).toBeCloseTo(13);
    expect(ex.metroClicks).toBeUndefined();
  });
});
