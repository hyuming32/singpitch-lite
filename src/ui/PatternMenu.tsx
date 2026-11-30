import { useEffect, useMemo, useRef, useState } from 'react';
import { buildExercise } from '../core/exercise';
import { displayNoteName } from './noteLabel';
import { BUILTIN_PATTERNS, type PatternDef } from '../core/patterns';
import {
  addCustomPattern,
  buildCustomPatternsExport,
  customPatternsExportFileName,
  deleteCustomPattern,
  draftFromPattern,
  emptyDraft,
  findPattern,
  importCustomPatterns,
  isCustomPattern,
  moveCustomPattern,
  updateCustomPattern,
  useCustomPatterns,
  type CustomPatternDraft,
} from '../state/customPatterns';
import { PatternEditorSheet, type PatternEditorMode } from './PatternEditorSheet';
import {
  MY_RANGE_NAME,
  formatBpm,
  getRangeBounds,
  toExerciseOptions,
  type PracticeSettings,
} from '../state/settings';
import { patternFit, resolveStartTonicForRange, type PatternFitResult } from '../state/vocalRange';
import { PatternCard } from './PatternCard';
import { RangeTestSheet } from './RangeTestSheet';
import { SettingsPanel } from './SettingsPanel';
import { VocalRangeCard } from './VocalRangeCard';

export interface CategoryInfo {
  id: string;
  label: string;
  description: string;
}

export const PATTERN_CATEGORIES: readonly CategoryInfo[] = [
  {
    id: '暖聲練習曲',
    label: '暖聲練習曲',
    description: '有節奏、有換氣的完整暖聲句子（∨ 是換氣，底線是 8 分音符）',
  },
  { id: '五聲', label: '五聲', description: '適合暖聲與音準起步' },
  { id: '大調', label: '大調', description: '建立調性與音程距離感' },
  { id: '小調', label: '小調', description: '熟悉小調色彩與半音變化' },
  { id: '跳音／琶音', label: '跳音／琶音', description: '訓練大音程跳唱與音域靈活度' },
  { id: '滑音／警笛', label: '滑音／警笛', description: '暖身與換聲過渡' },
  { id: '基礎', label: '基礎', description: '長音與半音' },
  {
    id: '視唱階梯',
    label: '視唱階梯',
    description: '照教材順序：Sol-Mi → La → Re-Do → 五聲 → Fa → 高音 Do → Ti → 音程 → 半音，一次只加一個新東西',
  },
  { id: '我的', label: '我的', description: '自訂的練習' },
];

const TRANSPOSE_LABELS: Record<PracticeSettings['transpose'], string> = {
  fixed: '固定',
  up: '逐半音上',
  'up-down': '上去再下來',
};

interface PatternMenuProps {
  settings: PracticeSettings;
  onUpdateSettings: (patch: Partial<PracticeSettings>) => void;
  onStartPractice: () => void;
  /** 每次加 1 就打開「新增圖案」（手機版頂端的＋） */
  newPatternSignal?: number;
}

interface EditorState {
  mode: PatternEditorMode;
  /** 編輯「我的」圖案時的 id */
  editId?: string;
  draft: CustomPatternDraft;
}

/** 音階練習圖案選單（支援 iPad 橫放三欄與 iPhone 直立單欄版面） */
export function PatternMenu({
  settings,
  onUpdateSettings,
  onStartPractice,
  newPatternSignal = 0,
}: PatternMenuProps) {
  const customs = useCustomPatterns();
  const selectedPattern: PatternDef = useMemo(
    () => findPattern(settings.patternId, customs),
    [settings.patternId, customs],
  );
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [cardMenuId, setCardMenuId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  function showToast(text: string) {
    setToast(text);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }

  function openNewEditor() {
    setCardMenuId(null);
    setEditor({ mode: 'new', draft: emptyDraft() });
  }

  useEffect(() => {
    if (newPatternSignal > 0) {
      openNewEditor();
    }
  }, [newPatternSignal]);

  const [activeCategory, setActiveCategory] = useState<string>(
    selectedPattern.category,
  );
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [rangeTestOpen, setRangeTestOpen] = useState(false);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState(false);
  const outNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (outNoticeTimerRef.current !== null) {
        window.clearTimeout(outNoticeTimerRef.current);
      }
    };
  }, []);

  const activeRangeBounds = useMemo(
    () => getRangeBounds(settings.rangeName, settings.myRange),
    [settings.rangeName, settings.myRange],
  );

  function handleSelectPattern(pat: PatternDef, fit: PatternFitResult) {
    const [low, high] = activeRangeBounds;
    const nextStart = resolveStartTonicForRange(
      pat,
      settings.startTonic,
      low,
      high,
    );
    onUpdateSettings({
      patternId: pat.id,
      ...(nextStart !== settings.startTonic ? { startTonic: nextStart } : {}),
      ...(pat.suggestedBpm !== undefined && pat.suggestedBpm !== settings.bpm
        ? { bpm: pat.suggestedBpm }
        : {}),
    });
    if (!fit.fits) {
      setOutOfRangeNotice(true);
      if (outNoticeTimerRef.current !== null) {
        window.clearTimeout(outNoticeTimerRef.current);
      }
      outNoticeTimerRef.current = window.setTimeout(() => {
        setOutOfRangeNotice(false);
      }, 2800);
    } else {
      setOutOfRangeNotice(false);
    }
  }

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const cat of PATTERN_CATEGORIES) {
      counts[cat.id] = 0;
    }
    for (const p of BUILTIN_PATTERNS) {
      counts[p.category] = (counts[p.category] ?? 0) + 1;
    }
    counts['我的'] = customs.length;
    return counts;
  }, [customs]);

  const currentCategoryInfo =
    PATTERN_CATEGORIES.find((c) => c.id === activeCategory) ??
    PATTERN_CATEGORIES[0]!;

  const visiblePatterns: PatternDef[] = useMemo(
    () =>
      activeCategory === '我的'
        ? customs
        : BUILTIN_PATTERNS.filter((p) => p.category === activeCategory),
    [activeCategory, customs],
  );

  function handleEditorSave(draft: CustomPatternDraft) {
    if (!editor) return;
    const saved =
      editor.mode === 'edit' && editor.editId
        ? updateCustomPattern(editor.editId, draft)
        : addCustomPattern(draft);
    if (!saved) {
      showToast('簡譜有錯，沒有儲存');
      return;
    }
    setEditor(null);
    setActiveCategory('我的');
    const fit = patternFit(saved, activeRangeBounds);
    handleSelectPattern(saved, fit);
    showToast(editor.mode === 'edit' ? '已儲存' : `已加到「我的」：${saved.name}`);
  }

  function handleDelete(id: string) {
    deleteCustomPattern(id);
    setConfirmDeleteId(null);
    setCardMenuId(null);
    setEditor(null);
    if (settings.patternId === id) {
      onUpdateSettings({ patternId: BUILTIN_PATTERNS[0]!.id });
    }
    showToast('已刪除');
  }

  function handleExport() {
    if (customs.length === 0) {
      showToast('「我的」還沒有圖案可以匯出');
      return;
    }
    const blob = new Blob([buildCustomPatternsExport(customs)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = customPatternsExportFileName();
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast(`已匯出 ${customs.length} 個圖案`);
  }

  async function handleImportFile(file: File | undefined) {
    if (!file) return;
    try {
      const text = await file.text();
      const r = importCustomPatterns(text);
      setActiveCategory('我的');
      const parts = [`新增 ${r.added} 個`];
      if (r.skipped) parts.push(`${r.skipped} 個已經有了`);
      if (r.invalid) parts.push(`${r.invalid} 個讀不懂`);
      showToast(`匯入完成：${parts.join('，')}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '匯入失敗');
    }
  }

  const hasRangeError = useMemo(() => {
    try {
      buildExercise(selectedPattern, toExerciseOptions(settings));
      return false;
    } catch {
      return true;
    }
  }, [selectedPattern, settings]);

  const rangeSummaryLabel =
    settings.rangeName === MY_RANGE_NAME && settings.myRange
      ? `我的音域（${displayNoteName(settings.myRange.low)}–${displayNoteName(settings.myRange.high)}）`
      : settings.rangeName;
  const mobileSummary = `${displayNoteName(settings.startTonic)} 起 · ${rangeSummaryLabel} · ${formatBpm(settings.bpm)} BPM · ${TRANSPOSE_LABELS[settings.transpose]}`;

  return (
    <div className="pattern-menu">
      {/* 平板／桌面左側分類欄 */}
      <aside className="cat-sidebar" aria-label="練習分類">
        <div className="cat-list">
          {PATTERN_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`cat-item ${activeCategory === cat.id ? 'is-active' : ''}`}
              onClick={() => setActiveCategory(cat.id)}
            >
              <span className="cat-item-label">{cat.label}</span>
              <span className="cat-item-count">{categoryCounts[cat.id] ?? 0}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="custom-pattern-btn"
          onClick={openNewEditor}
        >
          ＋ 自訂圖案
        </button>
      </aside>

      {/* 中間圖案卡片區（手機最上方含我的音域卡片＋分類膠囊；iPad 左欄最上方含我的音域卡片全寬） */}
      <section className="pattern-main">
        <VocalRangeCard
          settings={settings}
          pattern={selectedPattern}
          onUpdate={onUpdateSettings}
          onOpenRangeTest={() => setRangeTestOpen(true)}
        />

        {/* 手機版橫向膠囊分類列 */}
        <nav className="mobile-cat-pills" aria-label="練習分類">
          {PATTERN_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`cat-pill ${activeCategory === cat.id ? 'is-active' : ''}`}
              onClick={() => setActiveCategory(cat.id)}
            >
              <span>{cat.label}</span>
              <span className="cat-pill-count">{categoryCounts[cat.id] ?? 0}</span>
            </button>
          ))}
        </nav>

        <header className="pattern-main-header">
          <h2 className="pattern-cat-title">{currentCategoryInfo.label}</h2>
          <p className="pattern-cat-desc">{currentCategoryInfo.description}</p>
          {activeCategory === '我的' && (
            <div className="my-pattern-actions">
              <button type="button" className="my-action-btn is-primary" onClick={openNewEditor}>
                ＋ 新增
              </button>
              <button type="button" className="my-action-btn" onClick={handleExport}>
                匯出
              </button>
              <button
                type="button"
                className="my-action-btn"
                onClick={() => importInputRef.current?.click()}
              >
                匯入
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(e) => {
                  void handleImportFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
          )}
        </header>
        {toast && (
          <div className="pattern-out-toast is-info" role="status">
            {toast}
          </div>
        )}

        {outOfRangeNotice && (
          <div className="pattern-out-toast" role="status">
            這個音型超出目前音域
          </div>
        )}

        {visiblePatterns.length === 0 ? (
          <div className="pattern-empty-state">
            <p>還沒有自訂圖案。</p>
            <p>按「＋ 新增」自己寫一條，或在任何內建圖案右上角按「⋯」→「複製並編輯」。</p>
            <button type="button" className="my-action-btn is-primary" onClick={openNewEditor}>
              ＋ 新增圖案
            </button>
          </div>
        ) : (
          <div className="pattern-grid">
            {visiblePatterns.map((pat) => {
              const fit = patternFit(pat, activeRangeBounds);
              const mine = isCustomPattern(pat);
              const menuOpen = cardMenuId === pat.id;
              const idx = mine ? customs.findIndex((c) => c.id === pat.id) : -1;
              return (
                <div key={pat.id} className="pattern-card-wrap">
                  <PatternCard
                    pattern={pat}
                    selected={pat.id === selectedPattern.id}
                    fit={fit}
                    onSelect={() => handleSelectPattern(pat, fit)}
                  />
                  <button
                    type="button"
                    className={`pattern-card-more ${menuOpen ? 'is-open' : ''}`}
                    aria-label={`${pat.name} 更多動作`}
                    aria-expanded={menuOpen}
                    onClick={() => {
                      setConfirmDeleteId(null);
                      setCardMenuId(menuOpen ? null : pat.id);
                    }}
                  >
                    ⋯
                  </button>
                  {menuOpen && (
                    <div className="pattern-card-menu" role="menu">
                      {mine && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setCardMenuId(null);
                            setEditor({ mode: 'edit', editId: pat.id, draft: draftFromPattern(pat, false) });
                          }}
                        >
                          編輯
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setCardMenuId(null);
                          setEditor({ mode: 'copy', draft: draftFromPattern(pat, true) });
                        }}
                      >
                        複製並編輯
                      </button>
                      {mine && idx > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => moveCustomPattern(pat.id, -1)}
                        >
                          往前移
                        </button>
                      )}
                      {mine && idx >= 0 && idx < customs.length - 1 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => moveCustomPattern(pat.id, 1)}
                        >
                          往後移
                        </button>
                      )}
                      {mine && (
                        <button
                          type="button"
                          role="menuitem"
                          className="is-danger"
                          onClick={() =>
                            confirmDeleteId === pat.id
                              ? handleDelete(pat.id)
                              : setConfirmDeleteId(pat.id)
                          }
                        >
                          {confirmDeleteId === pat.id ? '再按一次刪除' : '刪除'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 平板／桌面右側設定欄 */}
      <aside className="settings-sidebar" aria-label="練習設定">
        <SettingsPanel
          pattern={selectedPattern}
          settings={settings}
          onUpdate={onUpdateSettings}
          onStartPractice={onStartPractice}
          onOpenRangeTest={() => setRangeTestOpen(true)}
        />
      </aside>

      {/* 手機版底部固定區（摘要 + 開始練唱） */}
      <div className="mobile-bottom-bar">
        <button
          type="button"
          className="mobile-summary-btn"
          onClick={() => setMobileSheetOpen(true)}
        >
          <span className="mobile-summary-text">{mobileSummary}</span>
          <span className="mobile-summary-action">調整 ›</span>
        </button>
        <button
          type="button"
          className="start-btn mobile-start-btn"
          disabled={hasRangeError}
          onClick={onStartPractice}
        >
          {hasRangeError ? '請先調整設定（超出音域）' : '開始練唱'}
        </button>
      </div>

      {/* 手機版全螢幕設定 Sheet */}
      {mobileSheetOpen && (
        <div
          className="mobile-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="練習設定"
        >
          <div className="mobile-sheet">
            <div className="mobile-sheet-header">
              <h3>練習設定</h3>
              <button
                type="button"
                className="sheet-close-btn"
                onClick={() => setMobileSheetOpen(false)}
              >
                完成
              </button>
            </div>
            <div className="mobile-sheet-body">
              <SettingsPanel
                pattern={selectedPattern}
                settings={settings}
                onUpdate={onUpdateSettings}
                onStartPractice={() => {
                  setMobileSheetOpen(false);
                  onStartPractice();
                }}
                onOpenRangeTest={() => setRangeTestOpen(true)}
                hideStartButton
              />
            </div>
          </div>
        </div>
      )}

      {/* 試唱測音域全螢幕 Sheet */}
      <RangeTestSheet
        open={rangeTestOpen}
        settings={settings}
        currentPattern={selectedPattern}
        onApplySettings={onUpdateSettings}
        onClose={() => setRangeTestOpen(false)}
      />
      {editor && (
        <PatternEditorSheet
          mode={editor.mode}
          initial={editor.draft}
          settings={settings}
          onCancel={() => setEditor(null)}
          onSave={handleEditorSave}
          {...(editor.mode === 'edit' && editor.editId
            ? { onDelete: () => handleDelete(editor.editId!) }
            : {})}
        />
      )}
    </div>
  );
}
