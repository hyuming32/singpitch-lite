import { beforeEach, describe, expect, it } from 'vitest';
import { BUILTIN_PATTERNS } from '../../core/patterns';
import {
  addCustomPattern,
  buildCustomPatternsExport,
  checkBars,
  CUSTOM_PATTERNS_STORAGE_KEY,
  deleteCustomPattern,
  draftFromPattern,
  emptyDraft,
  findPattern,
  getCustomPatterns,
  importCustomPatterns,
  moveCustomPattern,
  patternExists,
  resetCustomPatternsCache,
  sanitizeCustomPattern,
  updateCustomPattern,
} from '../customPatterns';

function installMemoryStorage(): Map<string, string> {
  const map = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
  return map;
}

let store: Map<string, string>;

beforeEach(() => {
  store = installMemoryStorage();
  resetCustomPatternsCache();
});

describe('我的圖案', () => {
  it('新增後存到本機、找得到、重新載入還在', () => {
    const p = addCustomPattern({
      ...emptyDraft(),
      name: '五音快跑',
      jianpu: '1_ 2_ 3_ 4_ 5 0 | 5_ 4_ 3_ 2_ 1 0',
      suggestedBpm: 88,
    })!;
    expect(p.id).toMatch(/^my-/);
    expect(p.category).toBe('我的');
    expect(p.suggestedBpm).toBe(88);
    expect(findPattern(p.id).name).toBe('五音快跑');
    expect(patternExists(p.id)).toBe(true);
    expect(store.get(CUSTOM_PATTERNS_STORAGE_KEY)).toContain('五音快跑');

    resetCustomPatternsCache();
    expect(getCustomPatterns().map((x) => x.name)).toEqual(['五音快跑']);
  });

  it('簡譜錯誤或沒有音不能存', () => {
    expect(addCustomPattern({ ...emptyDraft(), jianpu: '1 2 9' })).toBeNull();
    expect(addCustomPattern({ ...emptyDraft(), jianpu: '0 0' })).toBeNull();
    expect(getCustomPatterns()).toHaveLength(0);
  });

  it('複製內建圖案：名稱加（我的）、記住來源，內建本身不變', () => {
    const src = BUILTIN_PATTERNS.find((p) => p.id === 'etude-scale-triplets-68')!;
    const draft = draftFromPattern(src, true);
    expect(draft.name).toBe('音階三音組（6/8 一口氣）（我的）');
    expect(draft.meter).toBe('6/8');
    expect(draft.sourceId).toBe(src.id);
    const copy = addCustomPattern({ ...draft, jianpu: '1 2 3 0' })!;
    expect(copy.sourceId).toBe(src.id);
    expect(findPattern(src.id).jianpu).toBe(src.jianpu);
  });

  it('編輯、排序、刪除', () => {
    const a = addCustomPattern({ ...emptyDraft(), name: 'A', jianpu: '1 2 3' }, 1000)!;
    const b = addCustomPattern({ ...emptyDraft(), name: 'B', jianpu: '3 2 1' }, 2000)!;
    updateCustomPattern(a.id, { ...draftFromPattern(a, false), name: 'A2', suggestedBpm: 70 }, 3000);
    expect(findPattern(a.id).name).toBe('A2');
    expect(getCustomPatterns()[0]!.createdAt).toBe(1000);
    expect(getCustomPatterns()[0]!.updatedAt).toBe(3000);

    moveCustomPattern(b.id, -1);
    expect(getCustomPatterns().map((p) => p.name)).toEqual(['B', 'A2']);

    deleteCustomPattern(b.id);
    expect(getCustomPatterns().map((p) => p.name)).toEqual(['A2']);
    expect(findPattern(b.id).id).toBe(BUILTIN_PATTERNS[0]!.id);
  });

  it('匯出再匯入：相同內容略過，同 id 不同內容換新 id 不覆蓋，壞資料計數', () => {
    const a = addCustomPattern({ ...emptyDraft(), name: 'A', jianpu: '1 2 3' })!;
    const json = buildCustomPatternsExport();

    expect(importCustomPatterns(json)).toEqual({ added: 0, skipped: 1, invalid: 0 });

    const changed = JSON.parse(json);
    changed.patterns[0].name = 'A 改';
    changed.patterns.push({ id: 'my-bad', jianpu: '9 9' });
    const r = importCustomPatterns(JSON.stringify(changed));
    expect(r).toEqual({ added: 1, skipped: 0, invalid: 1 });
    const list = getCustomPatterns();
    expect(list).toHaveLength(2);
    expect(list[0]!.name).toBe('A');
    expect(list[1]!.name).toBe('A 改');
    expect(list[1]!.id).not.toBe(a.id);
  });

  it('不是圖案檔會丟出看得懂的錯誤', () => {
    expect(() => importCustomPatterns('not json')).toThrow('不是 SingPitch 圖案檔');
    expect(() => importCustomPatterns('{"format":"x"}')).toThrow('不是 SingPitch 圖案檔');
  });

  it('sanitize：拍號、弱起、建議速度超出範圍會被修正', () => {
    const p = sanitizeCustomPattern({
      jianpu: '1 2 3',
      meter: '5/4',
      pickup: -1,
      suggestedBpm: 999,
    })!;
    expect(p.meter).toBe('4/4');
    expect(p.pickup).toBeUndefined();
    expect(p.suggestedBpm).toBeUndefined();
  });
});

describe('小節拍數檢查', () => {
  it('標出拍數不對的小節，最後一小節不滿不算錯', () => {
    expect(checkBars('1 2 3 4 | 5 - - 0', '4/4', 0)).toEqual([]);
    expect(checkBars('1 2 3 | 5 - - 0', '4/4', 0)).toEqual([
      { bar: 1, beats: 3, expected: 4 },
    ]);
    expect(checkBars('1 2 3 4 | 5', '4/4', 0)).toEqual([]);
    expect(checkBars('5, | 1. 2_ 3 1', '4/4', 1)).toEqual([]);
    expect(checkBars('1_ 2_ 3_ | 4_ 5_ 6_', '6/8', 0)).toEqual([
      { bar: 1, beats: 1.5, expected: 3 },
    ]);
  });
});
