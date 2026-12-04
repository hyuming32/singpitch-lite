/** 真實鋼琴取樣庫（每 3 半音一個取樣，播放時以重新取樣微調音高） */

export interface PianoBank {
  /** 取樣檔取樣率 */
  readonly rate: number;
  /** 依 midi 由低到高排序 */
  readonly midis: Int32Array;
  readonly data: Float32Array[];
}

/** 取樣播放整體增益（取樣已正規化至峰值 0.9，對應原合成鋼琴的音量） */
export const SAMPLE_GAIN = 0.3;

/** 解析 piano.bin：header「SPPN」、版本、取樣率、筆數，接著每筆（midi, 長度），最後是 Int16 PCM */
export function parsePianoBank(buf: ArrayBuffer): PianoBank | null {
  if (buf.byteLength < 16) return null;
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x4e505053 /* 'SPPN' */) return null;
  const rate = dv.getUint32(8, true);
  const count = dv.getUint32(12, true);
  const midis = new Int32Array(count);
  const lens: number[] = [];
  let p = 16;
  for (let i = 0; i < count; i++) {
    midis[i] = dv.getUint32(p, true);
    lens.push(dv.getUint32(p + 4, true));
    p += 8;
  }
  const data: Float32Array[] = [];
  for (let i = 0; i < count; i++) {
    const n = lens[i]!;
    const f = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      f[k] = dv.getInt16(p + k * 2, true) / 32768;
    }
    p += n * 2;
    data.push(f);
  }
  return { rate, midis, data };
}

/** 找出最接近的取樣索引 */
export function nearestSample(bank: PianoBank, midiFloat: number): number {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < bank.midis.length; i++) {
    const d = Math.abs(bank.midis[i]! - midiFloat);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

/** 4 點 Hermite 內插 */
export function hermite(d: Float32Array, pos: number): number {
  const i = pos | 0;
  const f = pos - i;
  const n = d.length;
  const y0 = d[i - 1 >= 0 ? i - 1 : 0]!;
  const y1 = d[i < n ? i : n - 1]!;
  const y2 = d[i + 1 < n ? i + 1 : n - 1]!;
  const y3 = d[i + 2 < n ? i + 2 : n - 1]!;
  const c1 = 0.5 * (y2 - y0);
  const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
  const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  return ((c3 * f + c2) * f + c1) * f + y1;
}
