import { describe, expect, it } from 'vitest';
import { YIN } from '../../core/yin';
import { AdditivePiano } from '../dsp/piano';
import { parsePianoBank } from '../dsp/sampledPiano';

/** 產生與 piano.bin 同格式的測試取樣庫：A3、A4、A5 的純正弦 */
function makeBin(): ArrayBuffer {
  const rate = 32000;
  const midis = [57, 69, 81];
  const len = rate * 2;
  const buf = new ArrayBuffer(16 + midis.length * 8 + midis.length * len * 2);
  const dv = new DataView(buf);
  dv.setUint32(0, 0x4e505053, true);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, rate, true);
  dv.setUint32(12, midis.length, true);
  let p = 16;
  midis.forEach((m) => {
    dv.setUint32(p, m, true);
    dv.setUint32(p + 4, len, true);
    p += 8;
  });
  midis.forEach((m) => {
    const f = 440 * Math.pow(2, (m - 69) / 12);
    for (let i = 0; i < len; i++) {
      dv.setInt16(p, Math.round(Math.sin((2 * Math.PI * f * i) / rate) * 20000), true);
      p += 2;
    }
  });
  return buf;
}
const buf = makeBin();

describe('真實鋼琴取樣', () => {
  const bank = parsePianoBank(buf as ArrayBuffer)!;

  it('解析取樣庫', () => {
    expect(bank).not.toBeNull();
    expect(bank.midis.length).toBe(3);
    expect(bank.midis[0]).toBe(57);
    expect(bank.data[1]!.length).toBe(64000);
  });

  it('壞資料回傳 null', () => {
    expect(parsePianoBank(new ArrayBuffer(8))).toBeNull();
  });

  it.each([220, 261.63, 311.13, 440, 523.25])('播放 %s Hz 音高誤差小於 30 cents', (hz) => {
    const rate = 48000;
    const piano = new AdditivePiano(rate);
    piano.setBank(bank);
    const out = new Float32Array(rate);
    piano.on('n', hz);
    piano.render(out, 0, rate);
    const yin = new YIN();
    let detected = 0;
    for (let pos = 4096; pos + 2048 <= rate; pos += 512) {
      const [h] = yin.detect(out.subarray(pos, pos + 2048), rate);
      if (h > 0) detected = h;
    }
    expect(detected).toBeGreaterThan(0);
    expect(Math.abs(1200 * Math.log2(detected / hz))).toBeLessThan(30);
  });

  it('off() 後在 RELEASE 內淡出並移除發聲', () => {
    const rate = 48000;
    const piano = new AdditivePiano(rate);
    piano.setBank(bank);
    piano.on('n', 440);
    piano.render(new Float32Array(4800), 0, 4800);
    piano.off('n');
    piano.render(new Float32Array(rate), 0, rate);
    expect(piano.voiceCount).toBe(0);
  });
});
