import { parseKarokeJson, type LyricDocument } from './lyrics';

export const MAX_SONG_PACK_BYTES = 1024 * 1024 * 1024; // 1 GB

export interface SongPackTempo {
  bpm: number;
  firstBeat: number;
  beatsPerBar: number;
}

export interface SongPackKey {
  tonic: number;
  minor: boolean;
  sharps: number;
  name?: string;
}

export interface SongPackMeta {
  id: string;
  title: string;
  artist: string;
  durationSec: number;
  tempo?: SongPackTempo | null;
  key?: SongPackKey | null;
}

export interface SongPackData {
  version: 1 | 2;
  song: SongPackMeta;
  audio: {
    vocal: Uint8Array;
    music: Uint8Array;
    original: Uint8Array;
  };
  cover?: Uint8Array;
  lyrics: LyricDocument;
  midiBytes?: Uint8Array;
}

const EOCD_SIGNATURE = 0x06054b50;
const CD_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function findEocdOffset(bytes: Uint8Array, dv: DataView): number {
  const minOffset = Math.max(0, bytes.length - 22 - 65535);
  for (let pos = bytes.length - 22; pos >= minOffset; pos--) {
    if (dv.getUint32(pos, true) === EOCD_SIGNATURE) {
      const commentLen = dv.getUint16(pos + 20, true);
      if (pos + 22 + commentLen === bytes.length) {
        return pos;
      }
    }
  }
  throw new Error('無效的 ZIP 檔案（找不到結束目錄 EOCD）');
}

/** 讀取無壓縮（STORED, method 0）ZIP 檔，回傳檔名與位元組資料對應表 */
export function readStoredZip(bytes: Uint8Array): Map<string, Uint8Array> {
  if (bytes.length < 22) {
    throw new Error('無效的 ZIP 檔案（檔案過小）');
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(bytes, dv);

  const diskNumber = dv.getUint16(eocdOffset + 4, true);
  const cdStartDisk = dv.getUint16(eocdOffset + 6, true);
  const diskEntries = dv.getUint16(eocdOffset + 8, true);
  const totalEntries = dv.getUint16(eocdOffset + 10, true);
  const cdSize = dv.getUint32(eocdOffset + 12, true);
  const cdOffset = dv.getUint32(eocdOffset + 16, true);

  if (diskNumber !== 0 || cdStartDisk !== 0 || diskEntries !== totalEntries) {
    throw new Error('不支援分割磁片的 ZIP 檔案');
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('無效的 ZIP 檔案（中央目錄範圍錯誤）');
  }

  const entries = new Map<string, Uint8Array>();
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > eocdOffset || dv.getUint32(pos, true) !== CD_SIGNATURE) {
      throw new Error('無效的 ZIP 檔案（中央目錄標頭損毀）');
    }

    const method = dv.getUint16(pos + 10, true);
    if (method !== 0) {
      throw new Error('歌曲包有壓縮，請用 VocalMIDI 重新匯出');
    }

    const compSize = dv.getUint32(pos + 20, true);
    const uncompSize = dv.getUint32(pos + 24, true);
    if (compSize !== uncompSize) {
      throw new Error('無效的 ZIP 檔案（壓縮大小與原始大小不一致）');
    }

    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commentLen = dv.getUint16(pos + 32, true);
    const localHeaderOffset = dv.getUint32(pos + 42, true);

    if (pos + 46 + nameLen + extraLen + commentLen > eocdOffset) {
      throw new Error('無效的 ZIP 檔案（中央目錄項目超出範圍）');
    }

    let fileName: string;
    try {
      fileName = utf8Decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    } catch {
      throw new Error('無效的 ZIP 檔案（檔名非 UTF-8 編碼）');
    }

    pos += 46 + nameLen + extraLen + commentLen;

    if (
      localHeaderOffset + 30 > bytes.length ||
      dv.getUint32(localHeaderOffset, true) !== LOCAL_SIGNATURE
    ) {
      throw new Error(`無效的 ZIP 檔案（找不到 ${fileName} 的本地標頭）`);
    }

    const localMethod = dv.getUint16(localHeaderOffset + 8, true);
    if (localMethod !== 0) {
      throw new Error('歌曲包有壓縮，請用 VocalMIDI 重新匯出');
    }

    const localNameLen = dv.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = dv.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + uncompSize;

    if (dataEnd > bytes.length) {
      throw new Error(`無效的 ZIP 檔案（${fileName} 資料超出檔案結尾）`);
    }

    entries.set(fileName, bytes.subarray(dataStart, dataEnd));
  }

  return entries;
}

/** 檢查位元組是否為歌曲包（開頭 PK\\x03\\x04 且內含 song.json；讀取失敗回傳 false） */
export function isSongPack(bytes: Uint8Array): boolean {
  if (
    bytes.length < 4 ||
    bytes.byteLength > MAX_SONG_PACK_BYTES ||
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    bytes[2] !== 0x03 ||
    bytes[3] !== 0x04
  ) {
    return false;
  }
  try {
    const entries = readStoredZip(bytes);
    return entries.has('song.json');
  } catch {
    return false;
  }
}

function asRecord(val: unknown): Record<string, unknown> | null {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    return null;
  }
  return val as Record<string, unknown>;
}

function getAudioFile(
  audioObj: Record<string, unknown>,
  trackKey: 'vocal' | 'music' | 'original',
  entries: Map<string, Uint8Array>,
): Uint8Array {
  const track = asRecord(audioObj[trackKey]);
  if (!track || typeof track.file !== 'string' || track.file.trim().length === 0) {
    throw new Error(`歌曲包 song.json 缺少有效的 audio.${trackKey}.file 欄位`);
  }
  const bytes = entries.get(track.file);
  if (!bytes) {
    throw new Error(`歌曲包缺少音訊檔案：${track.file}`);
  }
  return bytes;
}

function parseTempo(raw: unknown): SongPackTempo {
  const obj = asRecord(raw);
  if (!obj) {
    throw new Error('歌曲包 song.json 缺少有效的 tempo 欄位');
  }
  if (
    typeof obj.bpm !== 'number' ||
    !Number.isFinite(obj.bpm) ||
    obj.bpm < 30 ||
    obj.bpm > 300
  ) {
    throw new Error('歌曲包 song.json 的 tempo.bpm 無效（須介於 30–300）');
  }
  if (
    typeof obj.first_beat !== 'number' ||
    !Number.isFinite(obj.first_beat) ||
    obj.first_beat < 0
  ) {
    throw new Error('歌曲包 song.json 的 tempo.first_beat 無效（須 >= 0）');
  }
  const beatsPerBar =
    typeof obj.beats_per_bar === 'number' &&
    Number.isInteger(obj.beats_per_bar) &&
    obj.beats_per_bar > 0
      ? obj.beats_per_bar
      : 4;
  return {
    bpm: obj.bpm,
    firstBeat: obj.first_beat,
    beatsPerBar,
  };
}

function parseKey(raw: unknown): SongPackKey | undefined {
  if (raw === null || raw === undefined) {
    return undefined;
  }
  const obj = asRecord(raw);
  if (!obj) {
    throw new Error('歌曲包 song.json 的 key 欄位格式錯誤');
  }
  if (
    typeof obj.tonic !== 'number' ||
    !Number.isInteger(obj.tonic) ||
    obj.tonic < 0 ||
    obj.tonic > 11 ||
    typeof obj.minor !== 'boolean' ||
    typeof obj.sharps !== 'number' ||
    !Number.isInteger(obj.sharps) ||
    obj.sharps < -7 ||
    obj.sharps > 7
  ) {
    throw new Error('歌曲包 song.json 的 key 欄位數值無效');
  }
  return {
    tonic: obj.tonic,
    minor: obj.minor,
    sharps: obj.sharps,
    ...(typeof obj.name === 'string' && obj.name.length > 0
      ? { name: obj.name }
      : {}),
  };
}

/** 解析並驗證歌曲包（v1 / v2 .f2y / .karaoke.zip） */
export function parseSongPack(bytes: Uint8Array): SongPackData {
  if (bytes.byteLength > MAX_SONG_PACK_BYTES) {
    throw new Error('歌曲包檔案超過 1 GB 上限');
  }

  const entries = readStoredZip(bytes);
  const songJsonBytes = entries.get('song.json');
  if (!songJsonBytes) {
    throw new Error('歌曲包缺少 song.json');
  }

  let rawSong: unknown;
  try {
    const songJsonText = utf8Decoder.decode(songJsonBytes);
    rawSong = JSON.parse(songJsonText);
  } catch {
    throw new Error('歌曲包 song.json 無法解析為有效 JSON');
  }

  const obj = asRecord(rawSong);
  if (!obj) {
    throw new Error('歌曲包 song.json 根物件格式錯誤');
  }

  if (obj.format !== 'karaoke-pack') {
    throw new Error('歌曲包 song.json 的 format 必須為 karaoke-pack');
  }

  if (typeof obj.version !== 'number' || !Number.isInteger(obj.version) || obj.version < 1) {
    throw new Error('歌曲包 song.json 的 version 欄位無效');
  }
  if (obj.version > 2) {
    throw new Error('歌曲包版本較新，請更新 App');
  }
  const version = obj.version as 1 | 2;

  if (typeof obj.id !== 'string' || obj.id.trim().length === 0) {
    throw new Error('歌曲包 song.json 缺少有效的 id 欄位');
  }
  if (typeof obj.title !== 'string' || obj.title.trim().length === 0) {
    throw new Error('歌曲包 song.json 缺少有效的 title 欄位');
  }
  if (typeof obj.artist !== 'string') {
    throw new Error('歌曲包 song.json 缺少有效的 artist 欄位');
  }
  if (
    typeof obj.duration_sec !== 'number' ||
    !Number.isFinite(obj.duration_sec) ||
    obj.duration_sec <= 0
  ) {
    throw new Error('歌曲包 song.json 的 duration_sec 欄位無效（須大於 0）');
  }
  if (obj.sample_rate !== 48000) {
    throw new Error('歌曲包 song.json 的 sample_rate 必須為 48000');
  }

  const audioObj = asRecord(obj.audio);
  if (!audioObj) {
    throw new Error('歌曲包 song.json 缺少 audio 欄位');
  }
  const vocal = getAudioFile(audioObj, 'vocal', entries);
  const music = getAudioFile(audioObj, 'music', entries);
  const original = getAudioFile(audioObj, 'original', entries);

  if (typeof obj.lyrics !== 'string' || obj.lyrics.trim().length === 0) {
    throw new Error('歌曲包 song.json 缺少有效的 lyrics 欄位');
  }
  const lyricsBytes = entries.get(obj.lyrics);
  if (!lyricsBytes) {
    throw new Error(`歌曲包缺少歌詞檔案：${obj.lyrics}`);
  }
  let lyrics: LyricDocument;
  try {
    const lyricsText = utf8Decoder.decode(lyricsBytes);
    lyrics = parseKarokeJson(lyricsText);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`歌曲包歌詞檔案（${obj.lyrics}）解析失敗：${detail}`);
  }

  let cover: Uint8Array | undefined;
  if (obj.cover !== null && obj.cover !== undefined) {
    if (typeof obj.cover !== 'string' || obj.cover.trim().length === 0) {
      throw new Error('歌曲包 song.json 的 cover 欄位格式錯誤');
    }
    const coverBytes = entries.get(obj.cover);
    if (!coverBytes) {
      throw new Error(`歌曲包缺少封面檔案：${obj.cover}`);
    }
    cover = coverBytes;
  }

  let midiBytes: Uint8Array | undefined;
  let tempo: SongPackTempo | null | undefined;
  let key: SongPackKey | undefined;

  if (version === 2) {
    if (obj.midi !== null && obj.midi !== undefined) {
      if (typeof obj.midi !== 'string' || obj.midi.trim().length === 0) {
        throw new Error('歌曲包 song.json 的 midi 欄位格式錯誤');
      }
      const rawMidi = entries.get(obj.midi);
      if (!rawMidi) {
        throw new Error(`歌曲包缺少 MIDI 檔案：${obj.midi}`);
      }
      if (
        rawMidi.length < 4 ||
        rawMidi[0] !== 0x4d ||
        rawMidi[1] !== 0x54 ||
        rawMidi[2] !== 0x68 ||
        rawMidi[3] !== 0x64
      ) {
        throw new Error(`歌曲包 MIDI 檔案（${obj.midi}）格式無效（缺少 MThd 檔頭）`);
      }
      midiBytes = rawMidi;
      tempo = parseTempo(obj.tempo);
    } else {
      tempo = obj.tempo !== null && obj.tempo !== undefined ? parseTempo(obj.tempo) : null;
    }
    key = parseKey(obj.key);
  }

  return {
    version,
    song: {
      id: obj.id,
      title: obj.title,
      artist: obj.artist,
      durationSec: obj.duration_sec,
      ...(tempo !== undefined ? { tempo } : {}),
      ...(key !== undefined ? { key } : {}),
    },
    audio: { vocal, music, original },
    ...(cover !== undefined ? { cover } : {}),
    lyrics,
    ...(midiBytes !== undefined ? { midiBytes } : {}),
  };
}
