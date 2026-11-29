import { describe, expect, it } from 'vitest';
import { buildExercise } from '../exercise';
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

  it('未開 phrasing 時維持舊版時間表', () => {
    const ex = buildExercise(find('five-tone-updown'), { startTonic: 60, low: 40, high: 90, bpm: 60 });
    expect(ex.total).toBeCloseTo(13);
    expect(ex.metroClicks).toBeUndefined();
  });
});
