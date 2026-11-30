import { describe, expect, it } from 'vitest';
import { parseJianpu } from '../../core/patterns';
import { applyKeypadKey, lastNoteState, type KeypadKey } from '../jianpuKeypad';

function press(keys: KeypadKey[], start = ''): string {
  return keys.reduce((t, k) => applyKeypadKey(t, k), start);
}

describe('簡譜鍵盤', () => {
  it('打出「1_ 2_ 3_ 4_ 5 0 | 5_ 4_ 3_ 2_ 1 0」', () => {
    const t = press([
      '1', 'eighth', '2', 'eighth', '3', 'eighth', '4', 'eighth', '5', '0', 'bar',
      '5', 'eighth', '4', 'eighth', '3', 'eighth', '2', 'eighth', '1', '0',
    ]);
    expect(t).toBe('1_ 2_ 3_ 4_ 5 0 | 5_ 4_ 3_ 2_ 1 0');
    expect(() => parseJianpu(t)).not.toThrow();
  });

  it('八度、升降、附點、16 分都改最後一個音', () => {
    expect(press(['1', 'octUp'])).toBe("1'");
    expect(press(['1', 'octUp', 'octDown', 'octDown'])).toBe('1,');
    expect(press(['3', 'flat'])).toBe('b3');
    expect(press(['3', 'flat', 'sharp'])).toBe('#3');
    expect(press(['3', 'sharp', 'sharp'])).toBe('3');
    expect(press(['5', 'dot'])).toBe('5.');
    expect(press(['5', 'eighth', 'eighth'])).toBe('5__');
    expect(press(['5', 'eighth', 'eighth', 'eighth'])).toBe('5');
    // 換氣、延長、小節線之後按修飾鍵，改的還是前面那個音
    expect(press(['5', 'breath', 'octUp'])).toBe("5' v");
  });

  it('換氣只接在音符後面；小節線不重複；延長不接在小節線後', () => {
    expect(press(['0', 'breath'])).toBe('0');
    expect(press(['1', 'bar', 'bar'])).toBe('1 |');
    expect(press(['1', 'bar', 'extend'])).toBe('1 |');
    expect(press(['1', 'extend', 'breath'])).toBe('1 - v');
  });

  it('刪除一個記號', () => {
    expect(applyKeypadKey('1 2 3', 'backspace')).toBe('1 2');
    expect(applyKeypadKey('', 'backspace')).toBe('');
  });

  it('最後一個音的狀態', () => {
    expect(lastNoteState("b3'__. v")).toEqual({ eighth: 2, dotted: true, sharp: false, flat: true });
    expect(lastNoteState('')).toBeNull();
  });
});
