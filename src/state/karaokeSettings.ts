import type { SongMode } from '../audio/karaoke/player';
import type { StorageLike } from './settings';

export const KARAOKE_SONG_STORAGE_PREFIX = 'singpitch-karaoke-song:';

export const KARAOKE_TRANSPOSE_MIN = -6;
export const KARAOKE_TRANSPOSE_MAX = 6;
export const KARAOKE_SPEED_MIN = 10;
/** 低於這個速度（%）提醒：錄音拉慢音質會變差 */
export const KARAOKE_SPEED_WARN_BELOW = 50;
export const KARAOKE_SPEED_MAX = 150;
export const KARAOKE_SPEED_STEP = 10;
export const KARAOKE_OFFSET_MIN = -30;
export const KARAOKE_OFFSET_MAX = 30;

export interface KaraokeSongSettings {
  mode: SongMode;
  vocalVolume: number;
  musicVolume: number;
  transposeSemitones: number;
  speedPercent: number;
  lyricsOffsetSec: number;
}

export const DEFAULT_KARAOKE_SONG_SETTINGS: KaraokeSongSettings = {
  mode: 'stems',
  vocalVolume: 30,
  musicVolume: 100,
  transposeSemitones: 0,
  speedPercent: 100,
  lyricsOffsetSec: 0,
};

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function clampTransposeSemitones(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(
    KARAOKE_TRANSPOSE_MIN,
    Math.min(KARAOKE_TRANSPOSE_MAX, Math.round(value)),
  );
}

export function clampSpeedPercent(value: number): number {
  if (!Number.isFinite(value)) return 100;
  const clamped = Math.max(
    KARAOKE_SPEED_MIN,
    Math.min(KARAOKE_SPEED_MAX, value),
  );
  return Math.round(clamped / KARAOKE_SPEED_STEP) * KARAOKE_SPEED_STEP;
}

export function clampVolumePercent(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function clampLyricsOffsetSec(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(
    KARAOKE_OFFSET_MIN,
    Math.min(KARAOKE_OFFSET_MAX, value),
  );
  return Math.round(clamped * 10) / 10;
}

export function sanitizeKaraokeSongSettings(
  raw: unknown,
): KaraokeSongSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_KARAOKE_SONG_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  const mode: SongMode = obj.mode === 'original' ? 'original' : 'stems';
  const vocalVolume =
    typeof obj.vocalVolume === 'number'
      ? clampVolumePercent(obj.vocalVolume, DEFAULT_KARAOKE_SONG_SETTINGS.vocalVolume)
      : DEFAULT_KARAOKE_SONG_SETTINGS.vocalVolume;
  const musicVolume =
    typeof obj.musicVolume === 'number'
      ? clampVolumePercent(obj.musicVolume, DEFAULT_KARAOKE_SONG_SETTINGS.musicVolume)
      : DEFAULT_KARAOKE_SONG_SETTINGS.musicVolume;
  const transposeSemitones =
    typeof obj.transposeSemitones === 'number'
      ? clampTransposeSemitones(obj.transposeSemitones)
      : DEFAULT_KARAOKE_SONG_SETTINGS.transposeSemitones;
  const speedPercent =
    typeof obj.speedPercent === 'number'
      ? clampSpeedPercent(obj.speedPercent)
      : DEFAULT_KARAOKE_SONG_SETTINGS.speedPercent;
  const lyricsOffsetSec =
    typeof obj.lyricsOffsetSec === 'number'
      ? clampLyricsOffsetSec(obj.lyricsOffsetSec)
      : DEFAULT_KARAOKE_SONG_SETTINGS.lyricsOffsetSec;

  return {
    mode,
    vocalVolume,
    musicVolume,
    transposeSemitones,
    speedPercent,
    lyricsOffsetSec,
  };
}

export function karaokeSongSettingsKey(songId: string): string {
  return `${KARAOKE_SONG_STORAGE_PREFIX}${songId}`;
}

export function loadKaraokeSongSettings(
  songId: string,
  storage: StorageLike | null = defaultStorage(),
): KaraokeSongSettings {
  if (!storage || !songId) return { ...DEFAULT_KARAOKE_SONG_SETTINGS };
  try {
    const raw = storage.getItem(karaokeSongSettingsKey(songId));
    if (!raw) return { ...DEFAULT_KARAOKE_SONG_SETTINGS };
    return sanitizeKaraokeSongSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_KARAOKE_SONG_SETTINGS };
  }
}

export function saveKaraokeSongSettings(
  songId: string,
  settings: KaraokeSongSettings,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage || !songId) return;
  try {
    const clean = sanitizeKaraokeSongSettings(settings);
    storage.setItem(karaokeSongSettingsKey(songId), JSON.stringify(clean));
  } catch {
    // 忽略 localStorage 寫入失敗（如隱私模式或空間已滿）
  }
}
