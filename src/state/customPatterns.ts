import { useSyncExternalStore } from 'react';
import {
  BUILTIN_PATTERNS,
  parseJianpu,
  type PatternDef,
  type PatternMeter,
} from '../core/patterns';

/** 「我的」圖案存在使用者裝置（localStorage），資料量很小，可同步讀取 */
export const CUSTOM_PATTERNS_STORAGE_KEY = 'singpitch-lite.customPatterns.v1';
export const CUSTOM_CATEGORY = '我的';
export const CUSTOM_PATTERNS_FILE_FORMAT = 'singpitch-patterns';
export const CUSTOM_PATTERNS_FILE_VERSION = 1;
export const SUGGESTED_BPM_MIN = 30;
export const SUGGESTED_BPM_MAX = 300;
export const CUSTOM_NAME_MAX = 40;
export const CUSTOM_TIP_MAX = 200;

const METERS: readonly PatternMeter[] = ['4/4', '3/4', '2/4', '6/8'];

export interface CustomPattern extends PatternDef {
  category: typeof CUSTOM_CATEGORY;
  /** 建議速度（選這個圖案時自動套用） */
  suggestedBpm?: number;
  /** 從哪個圖案複製來（內建或我的） */
  sourceId?: string;
  createdAt: number;
  updatedAt: number;
}

/** 編輯器表單內容（不含 id 與時間） */
export interface CustomPatternDraft {
  name: string;
  jianpu: string;
  chords: string;
  meter: PatternMeter;
  pickup: number;
  tip: string;
  suggestedBpm: number | null;
  glide?: boolean;
  sourceId?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | undefined {
  return typeof localStorage !== 'undefined' ? localStorage : undefined;
}

function newId(now: number): string {
  return `my-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** 驗證一筆圖案；壞資料回傳 null（簡譜解析失敗也算壞資料） */
export function sanitizeCustomPattern(raw: unknown, now = Date.now()): CustomPattern | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const o = raw as Record<string, unknown>;
  const jianpu = typeof o.jianpu === 'string' ? o.jianpu.trim() : '';
  if (!jianpu) {
    return null;
  }
  try {
    const parsed = parseJianpu(jianpu);
    if (!parsed.events.some((e) => e.semitone !== null)) {
      return null;
    }
  } catch {
    return null;
  }
  const name =
    typeof o.name === 'string' && o.name.trim()
      ? o.name.trim().slice(0, CUSTOM_NAME_MAX)
      : '我的圖案';
  const chords =
    typeof o.chords === 'string' && o.chords.trim() ? o.chords.trim() : 'I';
  const meter = METERS.includes(o.meter as PatternMeter)
    ? (o.meter as PatternMeter)
    : '4/4';
  const pickupNum = Number(o.pickup);
  const pickup =
    Number.isFinite(pickupNum) && pickupNum > 0 ? Math.min(pickupNum, 8) : 0;
  const bpmNum = Number(o.suggestedBpm);
  const suggestedBpm =
    o.suggestedBpm !== null &&
    o.suggestedBpm !== undefined &&
    Number.isFinite(bpmNum) &&
    bpmNum >= SUGGESTED_BPM_MIN &&
    bpmNum <= SUGGESTED_BPM_MAX
      ? Math.round(bpmNum * 10) / 10
      : undefined;
  const tip =
    typeof o.tip === 'string' && o.tip.trim()
      ? o.tip.trim().slice(0, CUSTOM_TIP_MAX)
      : undefined;
  const createdAt = Number.isFinite(Number(o.createdAt)) ? Number(o.createdAt) : now;
  const updatedAt = Number.isFinite(Number(o.updatedAt)) ? Number(o.updatedAt) : createdAt;
  const id =
    typeof o.id === 'string' && /^my-[a-z0-9-]{3,40}$/.test(o.id) ? o.id : newId(now);
  return {
    id,
    name,
    category: CUSTOM_CATEGORY,
    jianpu,
    chords,
    meter,
    ...(pickup > 0 ? { pickup } : {}),
    ...(tip ? { tip } : {}),
    ...(suggestedBpm !== undefined ? { suggestedBpm } : {}),
    ...(o.glide === true || /~/.test(jianpu) ? { glide: true } : {}),
    ...(typeof o.sourceId === 'string' && o.sourceId ? { sourceId: o.sourceId } : {}),
    createdAt,
    updatedAt,
  };
}

export function loadCustomPatterns(storage = defaultStorage()): CustomPattern[] {
  if (!storage) {
    return [];
  }
  try {
    const raw = storage.getItem(CUSTOM_PATTERNS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) {
      return [];
    }
    const seen = new Set<string>();
    const out: CustomPattern[] = [];
    for (const item of arr) {
      const p = sanitizeCustomPattern(item);
      if (p && !seen.has(p.id)) {
        seen.add(p.id);
        out.push(p);
      }
    }
    return out;
  } catch {
    return [];
  }
}

// ── 記憶體快取＋訂閱（給 React 用） ──────────────────────────────

let cache: CustomPattern[] | null = null;
const listeners = new Set<() => void>();

function current(): CustomPattern[] {
  if (cache === null) {
    cache = loadCustomPatterns();
  }
  return cache;
}

function commit(next: CustomPattern[], storage = defaultStorage()): void {
  cache = next;
  try {
    storage?.setItem(CUSTOM_PATTERNS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 儲存空間滿或私密模式：保留記憶體中的版本
  }
  for (const l of listeners) {
    l();
  }
}

export function getCustomPatterns(): CustomPattern[] {
  return current();
}

export function subscribeCustomPatterns(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook：自訂圖案清單（新增、修改、刪除後自動更新） */
export function useCustomPatterns(): CustomPattern[] {
  return useSyncExternalStore(subscribeCustomPatterns, current, current);
}

/** 測試用：清掉快取，下次重新從儲存讀取 */
export function resetCustomPatternsCache(): void {
  cache = null;
}

// ── 查找 ──────────────────────────────────────────────

/** 依 id 找圖案（內建＋我的）；找不到回傳第一個內建圖案 */
export function findPattern(
  id: string,
  customs: readonly CustomPattern[] = current(),
): PatternDef {
  return (
    BUILTIN_PATTERNS.find((p) => p.id === id) ??
    customs.find((p) => p.id === id) ??
    BUILTIN_PATTERNS[0]!
  );
}

export function patternExists(
  id: string,
  customs: readonly CustomPattern[] = current(),
): boolean {
  return BUILTIN_PATTERNS.some((p) => p.id === id) || customs.some((p) => p.id === id);
}

export function isCustomPattern(p: Pick<PatternDef, 'id'>): boolean {
  return p.id.startsWith('my-');
}

// ── 編輯 ──────────────────────────────────────────────

/** 由任一圖案產生編輯器表單內容（複製並編輯、編輯我的） */
export function draftFromPattern(p: PatternDef, asCopy: boolean): CustomPatternDraft {
  const custom = p as Partial<CustomPattern>;
  return {
    name: asCopy ? `${p.name}（我的）`.slice(0, CUSTOM_NAME_MAX) : p.name,
    jianpu: p.jianpu,
    chords: p.chords || 'I',
    meter: p.meter ?? '4/4',
    pickup: p.pickup ?? 0,
    tip: p.tip ?? '',
    suggestedBpm: custom.suggestedBpm ?? null,
    ...(p.glide ? { glide: true } : {}),
    ...(asCopy ? { sourceId: p.id } : custom.sourceId ? { sourceId: custom.sourceId } : {}),
  };
}

export function emptyDraft(): CustomPatternDraft {
  return {
    name: '',
    jianpu: '',
    chords: 'I',
    meter: '4/4',
    pickup: 0,
    tip: '',
    suggestedBpm: null,
  };
}

/** 新增；回傳新圖案（簡譜不合法時回傳 null） */
export function addCustomPattern(draft: CustomPatternDraft, now = Date.now()): CustomPattern | null {
  const p = sanitizeCustomPattern({ ...draft, id: newId(now), createdAt: now, updatedAt: now }, now);
  if (!p) {
    return null;
  }
  commit([...current(), p]);
  return p;
}

export function updateCustomPattern(
  id: string,
  draft: CustomPatternDraft,
  now = Date.now(),
): CustomPattern | null {
  const list = current();
  const idx = list.findIndex((p) => p.id === id);
  if (idx < 0) {
    return null;
  }
  const prev = list[idx]!;
  const p = sanitizeCustomPattern(
    { ...draft, id, createdAt: prev.createdAt, updatedAt: now },
    now,
  );
  if (!p) {
    return null;
  }
  const next = list.slice();
  next[idx] = p;
  commit(next);
  return p;
}

export function deleteCustomPattern(id: string): void {
  commit(current().filter((p) => p.id !== id));
}

/** 上移（-1）／下移（+1） */
export function moveCustomPattern(id: string, dir: -1 | 1): void {
  const list = current().slice();
  const idx = list.findIndex((p) => p.id === id);
  const to = idx + dir;
  if (idx < 0 || to < 0 || to >= list.length) {
    return;
  }
  [list[idx], list[to]] = [list[to]!, list[idx]!];
  commit(list);
}

// ── 匯出／匯入 ──────────────────────────────────────────

export function buildCustomPatternsExport(
  patterns: readonly CustomPattern[] = current(),
  now = Date.now(),
): string {
  return JSON.stringify(
    {
      format: CUSTOM_PATTERNS_FILE_FORMAT,
      version: CUSTOM_PATTERNS_FILE_VERSION,
      exportedAt: new Date(now).toISOString(),
      patterns,
    },
    null,
    2,
  );
}

export function customPatternsExportFileName(now = Date.now()): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `singpitch-我的圖案-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.json`;
}

export interface ImportResult {
  added: number;
  /** 內容完全相同而略過 */
  skipped: number;
  /** 無法辨識的筆數 */
  invalid: number;
}

function sameContent(a: CustomPattern, b: CustomPattern): boolean {
  return (
    a.name === b.name &&
    a.jianpu === b.jianpu &&
    a.chords === b.chords &&
    (a.meter ?? '4/4') === (b.meter ?? '4/4') &&
    (a.pickup ?? 0) === (b.pickup ?? 0) &&
    (a.tip ?? '') === (b.tip ?? '') &&
    (a.suggestedBpm ?? null) === (b.suggestedBpm ?? null)
  );
}

/**
 * 匯入：只加不蓋。內容完全相同的略過；同 id 但內容不同的當成新圖案（換新 id），不覆蓋原本的。
 * 檔案格式不對時丟出錯誤（訊息給使用者看）。
 */
export function importCustomPatterns(json: string, now = Date.now()): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('這不是 SingPitch 圖案檔（讀不懂 JSON）');
  }
  const obj = data as Record<string, unknown> | null;
  const items = Array.isArray(data)
    ? data
    : obj && obj.format === CUSTOM_PATTERNS_FILE_FORMAT && Array.isArray(obj.patterns)
      ? (obj.patterns as unknown[])
      : null;
  if (!items) {
    throw new Error('這不是 SingPitch 圖案檔');
  }
  const list = current().slice();
  const result: ImportResult = { added: 0, skipped: 0, invalid: 0 };
  let seq = 0;
  for (const item of items) {
    const p = sanitizeCustomPattern(item, now);
    if (!p) {
      result.invalid++;
      continue;
    }
    if (list.some((q) => sameContent(q, p))) {
      result.skipped++;
      continue;
    }
    if (list.some((q) => q.id === p.id)) {
      p.id = newId(now + ++seq);
    }
    list.push(p);
    result.added++;
  }
  if (result.added > 0) {
    commit(list);
  }
  return result;
}

// ── 小節拍數檢查（編輯器提示用） ──────────────────────────────

export interface BarCheck {
  bar: number;
  beats: number;
  expected: number;
}

/**
 * 依「|」檢查每小節拍數（四分音符＝1）；沒有寫「|」時改用自動分小節，只檢查最後是否補滿。
 * 回傳拍數不對的小節（弱起那小節以 pickup 為準）。
 */
export function checkBars(
  jianpu: string,
  meter: PatternMeter,
  pickup: number,
): BarCheck[] {
  const barQ = meter === '3/4' ? 3 : meter === '2/4' ? 2 : meter === '6/8' ? 3 : 4;
  let events;
  try {
    events = parseJianpu(jianpu).events;
  } catch {
    return [];
  }
  const out: BarCheck[] = [];
  const hasBars = events.some((e) => e.barAfter);
  if (!hasBars) {
    return out;
  }
  let sum = 0;
  let bar = 0;
  const flush = (isLast: boolean) => {
    const expected = bar === 0 && pickup > 0 ? pickup : barQ;
    if (Math.abs(sum - expected) > 1e-6 && !(isLast && sum < 1e-6)) {
      out.push({ bar: bar + 1, beats: sum, expected });
    }
    sum = 0;
    bar++;
  };
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    sum += e.beats;
    if (e.barAfter) {
      flush(false);
    }
  }
  if (sum > 1e-6) {
    // 最後一小節沒寫滿沒關係（練唱時會自動補休止），只有超過才提示
    const expected = bar === 0 && pickup > 0 ? pickup : barQ;
    if (sum > expected + 1e-6) {
      out.push({ bar: bar + 1, beats: sum, expected });
    }
  }
  return out;
}
