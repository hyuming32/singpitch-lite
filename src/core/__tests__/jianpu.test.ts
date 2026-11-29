import { describe, expect, it } from 'vitest';
import { formatJianpu, solfegeName, toJianpu } from '../jianpu';
import type { Key } from '../key';

describe('jianpu', () => {
  it('converts D major in fixed and movable modes', () => {
    const dMajor: Key = { tonicPc: 2, mode: 'major' };

    const fixed = [62, 66, 69, 74].map((m) => toJianpu(m, dMajor, 'fixed'));
    expect(fixed.map(formatJianpu)).toEqual(['2', '♯4', '6', '2']);
    expect(fixed.map((n) => n.octave)).toEqual([0, 0, 0, 1]);

    const movable = [62, 66, 69, 74].map((m) =>
      toJianpu(m, dMajor, 'movable', 62),
    );
    expect(movable.map(formatJianpu)).toEqual(['1', '3', '5', '1']);
    expect(movable.map((n) => n.octave)).toEqual([0, 0, 0, 1]);
  });

  it('handles D minor and Bb major', () => {
    const dMinor: Key = { tonicPc: 2, mode: 'minor' };
    expect(formatJianpu(toJianpu(65, dMinor, 'movable', 62))).toBe('♭3');
    expect(formatJianpu(toJianpu(73, dMinor, 'movable', 62))).toBe('7');

    const fixed73 = toJianpu(73, dMinor, 'fixed');
    expect(formatJianpu(fixed73)).toBe('♯1');
    expect(fixed73.octave).toBe(1);

    const bbMajor: Key = { tonicPc: 10, mode: 'major' };
    expect(formatJianpu(toJianpu(70, bbMajor, 'fixed'))).toBe('♭7');
    expect(formatJianpu(toJianpu(63, bbMajor, 'fixed'))).toBe('♭3');
  });

  it('produces solfege names', () => {
    const dMajor: Key = { tonicPc: 2, mode: 'major' };
    expect(solfegeName(66, dMajor, 'fixed')).toBe('Fi');
    expect(solfegeName(66, dMajor, 'movable')).toBe('Mi');

    const bbMajor: Key = { tonicPc: 10, mode: 'major' };
    expect(solfegeName(70, bbMajor, 'fixed')).toBe('Te');
  });

  it('uses chromatic solfege syllables (升用 i 母音、降用 e 母音)', () => {
    const cMajor: Key = { tonicPc: 0, mode: 'major' };
    const eMajor: Key = { tonicPc: 4, mode: 'major' };
    // E 大調固定調：F♯=♯4→Fi、C♯=♯1→Di、G♯=♯5→Si、D♯=♯2→Ri
    expect(solfegeName(66, eMajor, 'fixed')).toBe('Fi');
    expect(solfegeName(61, eMajor, 'fixed')).toBe('Di');
    expect(solfegeName(68, eMajor, 'fixed')).toBe('Si');
    expect(solfegeName(63, eMajor, 'fixed')).toBe('Ri');
    // A♭ 大調固定調：A♭=♭6→Le、B♭=♭7→Te、D♭=♭2→Ra、E♭=♭3→Me
    const abMajor: Key = { tonicPc: 8, mode: 'major' };
    expect(solfegeName(68, abMajor, 'fixed')).toBe('Le');
    expect(solfegeName(70, abMajor, 'fixed')).toBe('Te');
    expect(solfegeName(61, abMajor, 'fixed')).toBe('Ra');
    expect(solfegeName(63, abMajor, 'fixed')).toBe('Me');
    expect(solfegeName(60, cMajor, 'movable')).toBe('Do');
  });
});
