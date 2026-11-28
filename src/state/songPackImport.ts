import { parseMidi, type MidiAsset } from '../core/midi';
import { parseSongPack, type SongPackData } from '../core/songPack';
import type { ImportedLyricsEntry, LyricsStore } from './lyricsStore';
import {
  fnv1aHash,
  loadMidiSongSettings,
  saveMidiSongSettings,
  type MidiStore,
} from './midiLibrary';
import { songPackDataToEntry, type SongPackStore } from './songPackStore';

export interface ImportSongPackDeps {
  songPackStore: SongPackStore;
  midiStore: MidiStore;
  lyricsStore: LyricsStore;
  confirmReplace?: (title: string) => boolean;
}

export interface ImportSongPackResult {
  cancelled: boolean;
  pack: SongPackData;
  importedAt: string;
  midiInfo?: {
    id: string;
    hash: string;
    displayName: string;
    midiBytes: Uint8Array;
    asset: MidiAsset;
    lyricsEntry: ImportedLyricsEntry;
  };
}

/**
 * 解析並匯入 .f2y / .karaoke.zip 歌曲包至曲庫（共用邏輯，供 MIDI 頁與卡拉OK 頁呼叫）。
 * 若同 id 已存在且使用者取消取代，回傳 cancelled: true。
 */
export async function importSongPackBytes(
  bytes: Uint8Array,
  deps: ImportSongPackDeps,
): Promise<ImportSongPackResult> {
  const { songPackStore, midiStore, lyricsStore, confirmReplace } = deps;
  const pack = parseSongPack(bytes);
  const existingPack = await songPackStore.get(pack.song.id);
  const importedAt = new Date().toISOString();

  if (existingPack) {
    const confirmed = confirmReplace
      ? confirmReplace(pack.song.title)
      : typeof window !== 'undefined'
        ? window.confirm(`曲庫中已有「${pack.song.title}」，是否取代？`)
        : true;
    if (!confirmed) {
      return { cancelled: true, pack, importedAt };
    }
  }

  await songPackStore.put(songPackDataToEntry(pack, importedAt));

  if (!pack.midiBytes) {
    return { cancelled: false, pack, importedAt };
  }

  const midiBytes = pack.midiBytes;
  const asset = parseMidi(midiBytes);
  const hash = fnv1aHash(midiBytes);

  // 若同 id 取代時 MIDI hash 變動，保留舊個人設定（移調、混音、A–B、字幕偏移）
  const prevMidi = await midiStore.get(pack.song.id);
  if (prevMidi && prevMidi.hash !== hash && !loadMidiSongSettings(hash)) {
    const prevSettings = loadMidiSongSettings(prevMidi.hash);
    if (prevSettings) {
      saveMidiSongSettings(hash, prevSettings);
    }
  }

  const lyricsEntry: ImportedLyricsEntry = {
    id: pack.song.id,
    fileName: 'lyrics.json',
    importedAt,
    document: pack.lyrics,
  };
  await lyricsStore.put(lyricsEntry);

  const displayName = pack.song.artist
    ? `${pack.song.title}－${pack.song.artist}`
    : pack.song.title;

  await midiStore.put({
    id: pack.song.id,
    hash,
    name: displayName,
    importedAt,
    bytes: midiBytes,
  });

  return {
    cancelled: false,
    pack,
    importedAt,
    midiInfo: {
      id: pack.song.id,
      hash,
      displayName,
      midiBytes,
      asset,
      lyricsEntry,
    },
  };
}
