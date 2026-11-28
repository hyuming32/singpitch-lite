import { describe, expect, it } from 'vitest';
import { isSongPack, parseSongPack, readStoredZip } from '../songPack';

const utf8Encoder = new TextEncoder();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i]!;
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntryInput {
  name: string;
  data: Uint8Array;
  method?: number;
  localExtra?: Uint8Array;
  cdExtra?: Uint8Array;
}

function buildZip(entries: ZipEntryInput[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = utf8Encoder.encode(entry.name);
    const data = entry.data;
    const method = entry.method ?? 0;
    const crc = crc32(data);
    const localExtra = entry.localExtra ?? new Uint8Array(0);
    const cdExtra = entry.cdExtra ?? new Uint8Array(0);

    const localHeader = new Uint8Array(30 + nameBytes.length + localExtra.length);
    const ldv = new DataView(localHeader.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, 0x0800, true); // UTF-8
    ldv.setUint16(8, method, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, data.length, true);
    ldv.setUint32(22, data.length, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, localExtra.length, true);
    localHeader.set(nameBytes, 30);
    localHeader.set(localExtra, 30 + nameBytes.length);

    localParts.push(localHeader, data);

    const cdHeader = new Uint8Array(46 + nameBytes.length + cdExtra.length);
    const cdv = new DataView(cdHeader.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, method, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, data.length, true);
    cdv.setUint32(24, data.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, cdExtra.length, true);
    cdv.setUint32(42, offset, true);
    cdHeader.set(nameBytes, 46);
    cdHeader.set(cdExtra, 46 + nameBytes.length);
    cdParts.push(cdHeader);

    offset += localHeader.length + data.length;
  }

  const cdSize = cdParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, offset, true);

  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of [...localParts, ...cdParts, eocd]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function makeDummyMp3(tag: string): Uint8Array {
  return utf8Encoder.encode(`ID3-${tag}`);
}

function makeDummyMidi(): Uint8Array {
  return new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06, 0x00, 0x01, 0x00, 0x01,
    0x01, 0xe0,
  ]);
}

function makeLyricsJson(): Uint8Array {
  return utf8Encoder.encode(
    JSON.stringify({
      version: 1,
      display: { zhuyin: true, neutral_tone: true },
      lines: [
        {
          time: 1.0,
          text: '夢一場',
          tokens: [{ t: '夢', kind: 'han', reading: 'ㄇㄥˋ', start: 1.0, end: 1.5 }],
        },
      ],
    }),
  );
}

function makeBaseSongJson(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 'karaoke-pack',
    version: 2,
    id: 'song-uuid-1',
    title: '夢一場',
    artist: '那英',
    duration_sec: 245.5,
    sample_rate: 48000,
    audio: {
      vocal: { file: 'vocal.mp3', gain: 1.0 },
      music: { file: 'music.mp3', gain: 1.0 },
      original: { file: 'original.mp3', gain: 1.0 },
    },
    lyrics: 'lyrics.json',
    cover: 'cover.jpg',
    midi: 'melody.mid',
    tempo: { bpm: 72, first_beat: 0.84, beats_per_bar: 4 },
    key: { tonic: 2, minor: false, sharps: 2, name: 'D 大調' },
    unknown_future_field: { foo: 'bar' },
    ...overrides,
  };
}

describe('songPack STORED zip 與歌曲包解析', () => {
  it('readStoredZip 正確讀取 local header extra length 與中央目錄不同的檔案', () => {
    const zip = buildZip([
      {
        name: '中文.txt',
        data: utf8Encoder.encode('hello'),
        localExtra: new Uint8Array([1, 2, 3, 4]),
        cdExtra: new Uint8Array([9]),
      },
    ]);
    const map = readStoredZip(zip);
    expect(utf8Encoder.encode('hello')).toEqual(map.get('中文.txt'));
  });

  it('正確解析 v1 歌曲包', () => {
    const songJson = makeBaseSongJson({
      version: 1,
      midi: undefined,
      tempo: undefined,
      key: undefined,
      cover: null,
    });
    const zip = buildZip([
      { name: 'song.json', data: utf8Encoder.encode(JSON.stringify(songJson)) },
      { name: 'vocal.mp3', data: makeDummyMp3('vocal') },
      { name: 'music.mp3', data: makeDummyMp3('music') },
      { name: 'original.mp3', data: makeDummyMp3('orig') },
      { name: 'lyrics.json', data: makeLyricsJson() },
    ]);
    expect(isSongPack(zip)).toBe(true);
    const parsed = parseSongPack(zip);
    expect(parsed.version).toBe(1);
    expect(parsed.song.id).toBe('song-uuid-1');
    expect(parsed.song.title).toBe('夢一場');
    expect(parsed.midiBytes).toBeUndefined();
    expect(parsed.cover).toBeUndefined();
    expect(parsed.lyrics.lines).toHaveLength(1);
  });

  it('正確解析 v2 有 MIDI 歌曲包（含忽略不認得欄位）', () => {
    const songJson = makeBaseSongJson();
    const midi = makeDummyMidi();
    const cover = new Uint8Array([0xff, 0xd8, 0xff]);
    const zip = buildZip([
      { name: 'song.json', data: utf8Encoder.encode(JSON.stringify(songJson)) },
      { name: 'vocal.mp3', data: makeDummyMp3('vocal') },
      { name: 'music.mp3', data: makeDummyMp3('music') },
      { name: 'original.mp3', data: makeDummyMp3('orig') },
      { name: 'lyrics.json', data: makeLyricsJson() },
      { name: 'melody.mid', data: midi },
      { name: 'cover.jpg', data: cover },
    ]);
    const parsed = parseSongPack(zip);
    expect(parsed.version).toBe(2);
    expect(parsed.song.tempo).toEqual({ bpm: 72, firstBeat: 0.84, beatsPerBar: 4 });
    expect(parsed.song.key).toEqual({ tonic: 2, minor: false, sharps: 2, name: 'D 大調' });
    expect(parsed.midiBytes).toEqual(midi);
    expect(parsed.cover).toEqual(cover);
  });

  it('正確解析 v2 無 MIDI（midi: null）歌曲包', () => {
    const songJson = makeBaseSongJson({ midi: null, tempo: null, key: undefined });
    const zip = buildZip([
      { name: 'song.json', data: utf8Encoder.encode(JSON.stringify(songJson)) },
      { name: 'vocal.mp3', data: makeDummyMp3('vocal') },
      { name: 'music.mp3', data: makeDummyMp3('music') },
      { name: 'original.mp3', data: makeDummyMp3('orig') },
      { name: 'lyrics.json', data: makeLyricsJson() },
      { name: 'cover.jpg', data: new Uint8Array([1, 2]) },
    ]);
    const parsed = parseSongPack(zip);
    expect(parsed.version).toBe(2);
    expect(parsed.midiBytes).toBeUndefined();
    expect(parsed.song.tempo).toBeNull();
  });

  it('遇到壓縮成員（method != 0）丟出指定中文錯誤，isSongPack 回 false', () => {
    const zip = buildZip([
      { name: 'song.json', data: utf8Encoder.encode('{}'), method: 8 },
    ]);
    expect(isSongPack(zip)).toBe(false);
    expect(() => readStoredZip(zip)).toThrow('歌曲包有壓縮，請用 VocalMIDI 重新匯出');
  });

  it('缺少 vocal.mp3 時丟出明確中文錯誤', () => {
    const songJson = makeBaseSongJson({ midi: null, tempo: null, cover: null });
    const zip = buildZip([
      { name: 'song.json', data: utf8Encoder.encode(JSON.stringify(songJson)) },
      { name: 'music.mp3', data: makeDummyMp3('music') },
      { name: 'original.mp3', data: makeDummyMp3('orig') },
      { name: 'lyrics.json', data: makeLyricsJson() },
    ]);
    expect(() => parseSongPack(zip)).toThrow(/vocal\.mp3/);
  });

  it('v2 midi 有值但沒有 tempo 時丟出錯誤', () => {
    const songJson = makeBaseSongJson({ tempo: null, cover: null });
    const zip = buildZip([
      { name: 'song.json', data: utf8Encoder.encode(JSON.stringify(songJson)) },
      { name: 'vocal.mp3', data: makeDummyMp3('vocal') },
      { name: 'music.mp3', data: makeDummyMp3('music') },
      { name: 'original.mp3', data: makeDummyMp3('orig') },
      { name: 'lyrics.json', data: makeLyricsJson() },
      { name: 'melody.mid', data: makeDummyMidi() },
    ]);
    expect(() => parseSongPack(zip)).toThrow(/tempo/);
  });

  it('version 3 時丟出更新 App 錯誤', () => {
    const songJson = makeBaseSongJson({ version: 3 });
    const zip = buildZip([
      { name: 'song.json', data: utf8Encoder.encode(JSON.stringify(songJson)) },
    ]);
    expect(() => parseSongPack(zip)).toThrow('歌曲包版本較新，請更新 App');
  });

  it('非 zip 資料時 isSongPack 回傳 false，parseSongPack 丟錯', () => {
    const notZip = utf8Encoder.encode('MThd\x00\x00\x00\x06');
    expect(isSongPack(notZip)).toBe(false);
    expect(() => parseSongPack(notZip)).toThrow();
  });
});
