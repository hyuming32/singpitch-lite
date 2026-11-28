import { describe, expect, it } from 'vitest';
import {
  MemorySongPackStore,
  songPackDataToEntry,
} from '../songPackStore';
import type { SongPackData } from '../../core/songPack';

function makePackData(id: string, title: string, withMidi = true): SongPackData {
  return {
    version: 2,
    song: {
      id,
      title,
      artist: '測試歌手',
      durationSec: 180,
      tempo: withMidi ? { bpm: 120, firstBeat: 0.5, beatsPerBar: 4 } : null,
      key: { tonic: 0, minor: false, sharps: 0, name: 'C 大調' },
    },
    audio: {
      vocal: new Uint8Array([1, 2, 3]),
      music: new Uint8Array([4, 5, 6]),
      original: new Uint8Array([7, 8, 9]),
    },
    cover: new Uint8Array([0xff, 0xd8]),
    lyrics: {
      lines: [
        {
          time: 1,
          text: '測試',
          tokens: [{ text: '測試', start: 1, end: 2 }],
        },
      ],
    },
    ...(withMidi ? { midiBytes: new Uint8Array([0x4d, 0x54, 0x68, 0x64]) } : {}),
  };
}

describe('MemorySongPackStore', () => {
  it('支援 put / get / list / delete 與同 id 取代', async () => {
    const store = new MemorySongPackStore();
    expect(store.persistent).toBe(false);

    const entry1 = songPackDataToEntry(
      makePackData('id-1', '第一首', true),
      '2026-11-29T01:00:00Z',
    );
    const entry2 = songPackDataToEntry(
      makePackData('id-2', '第二首', false),
      '2026-11-29T02:00:00Z',
    );
    await store.put(entry1);
    await store.put(entry2);

    const list1 = await store.list();
    expect(list1.map((x) => x.id)).toEqual(['id-2', 'id-1']);
    expect(list1[0]!.hasMidi).toBe(false);
    expect(list1[1]!.hasMidi).toBe(true);

    const got1 = await store.get('id-1');
    expect(got1?.title).toBe('第一首');
    expect(got1?.midiBytes).toEqual(new Uint8Array([0x4d, 0x54, 0x68, 0x64]));

    // 同 id 取代
    const updated1 = songPackDataToEntry(
      makePackData('id-1', '第一首（新版）', true),
      '2026-11-29T03:00:00Z',
    );
    await store.put(updated1);
    const list2 = await store.list();
    expect(list2).toHaveLength(2);
    expect(list2[0]!.id).toBe('id-1');
    expect((await store.get('id-1'))?.title).toBe('第一首（新版）');

    await store.delete('id-2');
    expect(await store.get('id-2')).toBeNull();
    expect(await store.list()).toHaveLength(1);
  });
});
