import { describe, expect, it } from 'vitest';
import {
  clampLyricsOffsetSec,
  clampSpeedPercent,
  clampTransposeSemitones,
  DEFAULT_KARAOKE_SONG_SETTINGS,
  KARAOKE_SONG_STORAGE_PREFIX,
  loadKaraokeSongSettings,
  saveKaraokeSongSettings,
} from '../karaokeSettings';
import type { StorageLike } from '../settings';

function createMemoryStorage(): StorageLike & { raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    getItem: (k) => raw.get(k) ?? null,
    setItem: (k, v) => {
      raw.set(k, v);
    },
  };
}

describe('karaokeSettings 個人設定讀寫與夾限', () => {
  it('未儲存時回傳預設值', () => {
    const storage = createMemoryStorage();
    expect(loadKaraokeSongSettings('song-1', storage)).toEqual(
      DEFAULT_KARAOKE_SONG_SETTINGS,
    );
  });

  it('可儲存並依 song id 讀回，且 key 使用 singpitch-karaoke-song:<id>', () => {
    const storage = createMemoryStorage();
    saveKaraokeSongSettings(
      'song-abc',
      {
        mode: 'original',
        vocalVolume: 55,
        musicVolume: 80,
        transposeSemitones: -3,
        speedPercent: 90,
        lyricsOffsetSec: 0.4,
      },
      storage,
    );
    expect(storage.raw.has(`${KARAOKE_SONG_STORAGE_PREFIX}song-abc`)).toBe(true);
    expect(loadKaraokeSongSettings('song-abc', storage)).toEqual({
      mode: 'original',
      vocalVolume: 55,
      musicVolume: 80,
      transposeSemitones: -3,
      speedPercent: 90,
      lyricsOffsetSec: 0.4,
    });
  });

  it('速度、移調與字幕偏移範圍夾限正確', () => {
    expect(clampTransposeSemitones(-12)).toBe(-6);
    expect(clampTransposeSemitones(10)).toBe(6);
    expect(clampTransposeSemitones(2.4)).toBe(2);

    expect(clampSpeedPercent(20)).toBe(25);
    expect(clampSpeedPercent(300)).toBe(200);
    expect(clampSpeedPercent(200)).toBe(200);
    expect(clampSpeedPercent(114)).toBe(115);

    expect(clampLyricsOffsetSec(0.1 + 0.2)).toBe(0.3);
    expect(clampLyricsOffsetSec(-99)).toBe(-30);
    expect(clampLyricsOffsetSec(99)).toBe(30);
  });
});
