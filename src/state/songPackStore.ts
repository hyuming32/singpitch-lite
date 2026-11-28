import type { LyricDocument } from '../core/lyrics';
import type {
  SongPackData,
  SongPackKey,
  SongPackTempo,
} from '../core/songPack';
import { openSingpitchDb, SONGS_STORE_NAME } from './db';

export interface SongPackLibraryMeta {
  id: string;
  version: 1 | 2;
  title: string;
  artist: string;
  durationSec: number;
  tempo?: SongPackTempo | null;
  key?: SongPackKey | null;
  hasMidi: boolean;
  hasCover: boolean;
  importedAt: string;
}

export interface SongPackEntry extends SongPackLibraryMeta {
  vocalBlob: Blob;
  musicBlob: Blob;
  originalBlob: Blob;
  coverBlob?: Blob;
  lyrics: LyricDocument;
  midiBytes?: Uint8Array;
}

export interface SongPackStore {
  readonly persistent: boolean;
  list(): Promise<SongPackLibraryMeta[]>;
  get(id: string): Promise<SongPackEntry | null>;
  put(entry: SongPackEntry): Promise<void>;
  delete(id: string): Promise<void>;
}

function toMeta(entry: SongPackEntry): SongPackLibraryMeta {
  return {
    id: entry.id,
    version: entry.version,
    title: entry.title,
    artist: entry.artist,
    durationSec: entry.durationSec,
    ...(entry.tempo !== undefined ? { tempo: entry.tempo } : {}),
    ...(entry.key !== undefined ? { key: entry.key } : {}),
    hasMidi: entry.hasMidi,
    hasCover: entry.hasCover,
    importedAt: entry.importedAt,
  };
}

function cloneLyrics(doc: LyricDocument): LyricDocument {
  return {
    ...doc,
    ...(doc.display ? { display: { ...doc.display } } : {}),
    lines: doc.lines.map((line) => ({
      ...line,
      tokens: line.tokens.map((tok) => ({ ...tok })),
    })),
  };
}

function cloneEntry(entry: SongPackEntry): SongPackEntry {
  return {
    ...toMeta(entry),
    vocalBlob: entry.vocalBlob,
    musicBlob: entry.musicBlob,
    originalBlob: entry.originalBlob,
    ...(entry.coverBlob ? { coverBlob: entry.coverBlob } : {}),
    lyrics: cloneLyrics(entry.lyrics),
    ...(entry.midiBytes ? { midiBytes: new Uint8Array(entry.midiBytes) } : {}),
  };
}

/** 將解析後的歌曲包資料轉成曲庫儲存項目 */
export function songPackDataToEntry(
  data: SongPackData,
  importedAt: string = new Date().toISOString(),
): SongPackEntry {
  return {
    id: data.song.id,
    version: data.version,
    title: data.song.title,
    artist: data.song.artist,
    durationSec: data.song.durationSec,
    ...(data.song.tempo !== undefined ? { tempo: data.song.tempo } : {}),
    ...(data.song.key !== undefined ? { key: data.song.key } : {}),
    hasMidi: data.midiBytes !== undefined,
    hasCover: data.cover !== undefined,
    importedAt,
    vocalBlob: new Blob([new Uint8Array(data.audio.vocal)], { type: 'audio/mpeg' }),
    musicBlob: new Blob([new Uint8Array(data.audio.music)], { type: 'audio/mpeg' }),
    originalBlob: new Blob([new Uint8Array(data.audio.original)], {
      type: 'audio/mpeg',
    }),
    ...(data.cover
      ? { coverBlob: new Blob([new Uint8Array(data.cover)], { type: 'image/jpeg' }) }
      : {}),
    lyrics: cloneLyrics(data.lyrics),
    ...(data.midiBytes ? { midiBytes: new Uint8Array(data.midiBytes) } : {}),
  };
}

/** 記憶體版歌曲包曲庫（供測試與無 IndexedDB 環境使用） */
export class MemorySongPackStore implements SongPackStore {
  readonly persistent = false;
  private readonly items = new Map<string, SongPackEntry>();

  async list(): Promise<SongPackLibraryMeta[]> {
    return [...this.items.values()]
      .map(toMeta)
      .sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  }

  async get(id: string): Promise<SongPackEntry | null> {
    const found = this.items.get(id);
    return found ? cloneEntry(found) : null;
  }

  async put(entry: SongPackEntry): Promise<void> {
    this.items.set(entry.id, cloneEntry(entry));
  }

  async delete(id: string): Promise<void> {
    this.items.delete(id);
  }
}

/** IndexedDB 版歌曲包曲庫 */
export class IndexedDbSongPackStore implements SongPackStore {
  readonly persistent = true;
  private dbPromise: Promise<IDBDatabase> | null = null;

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }
    this.dbPromise = openSingpitchDb().catch((err) => {
      this.dbPromise = null;
      throw err;
    });
    return this.dbPromise;
  }

  async list(): Promise<SongPackLibraryMeta[]> {
    const db = await this.openDb();
    return new Promise<SongPackLibraryMeta[]>((resolve, reject) => {
      const tx = db.transaction(SONGS_STORE_NAME, 'readonly');
      const store = tx.objectStore(SONGS_STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as SongPackEntry[]) ?? [];
        resolve(
          rows
            .map(toMeta)
            .sort((a, b) => b.importedAt.localeCompare(a.importedAt)),
        );
      };
      req.onerror = () => reject(req.error ?? new Error('讀取歌曲包清單失敗'));
    });
  }

  async get(id: string): Promise<SongPackEntry | null> {
    const db = await this.openDb();
    return new Promise<SongPackEntry | null>((resolve, reject) => {
      const tx = db.transaction(SONGS_STORE_NAME, 'readonly');
      const store = tx.objectStore(SONGS_STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const row = req.result as
          | (Omit<SongPackEntry, 'midiBytes'> & {
              midiBytes?: Uint8Array | ArrayBuffer;
            })
          | undefined;
        if (!row) {
          resolve(null);
          return;
        }
        const { midiBytes: rawMidiBytes, ...rest } = row;
        const midiBytes =
          rawMidiBytes === undefined
            ? undefined
            : rawMidiBytes instanceof Uint8Array
              ? rawMidiBytes
              : new Uint8Array(rawMidiBytes);
        resolve(
          cloneEntry({
            ...rest,
            ...(midiBytes ? { midiBytes } : {}),
          }),
        );
      };
      req.onerror = () => reject(req.error ?? new Error('讀取歌曲包失敗'));
    });
  }

  async put(entry: SongPackEntry): Promise<void> {
    const db = await this.openDb();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SONGS_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SONGS_STORE_NAME);
      const req = store.put(cloneEntry(entry));
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error('儲存歌曲包失敗'));
    });
  }

  async delete(id: string): Promise<void> {
    const db = await this.openDb();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SONGS_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SONGS_STORE_NAME);
      const req = store.delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error('刪除歌曲包失敗'));
    });
  }
}

/** 建立環境適合的歌曲包曲庫實作（不支援 IndexedDB 時退回記憶體版） */
export function createSongPackStore(): SongPackStore {
  if (typeof indexedDB !== 'undefined') {
    return new IndexedDbSongPackStore();
  }
  return new MemorySongPackStore();
}
