import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { flushSync } from 'react-dom';
import {
  BPM_MAX,
  BPM_MIN,
  filterBpmInputChars,
  formatBpm,
} from '../state/settings';

export interface UseBpmEditOptions {
  bpm: number;
  /** 允許的最低／最高 BPM，省略時 40–208 */
  minBpm?: number;
  maxBpm?: number;
  onCommit: (nextBpm: number) => void;
  onEditingChange?: (editing: boolean) => void;
}

/** 管理 BPM 直接輸入狀態：點數字開啟小數輸入框並全選，Enter／失焦套用，Esc 取消 */
export function useBpmEdit({
  bpm,
  minBpm = BPM_MIN,
  maxBpm = BPM_MAX,
  onCommit,
  onEditingChange,
}: UseBpmEditOptions) {
  const parseInRange = (raw: string): number | null => {
    const t = raw.trim();
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(t)) return null;
    const n = Number(t);
    if (!Number.isFinite(n)) return null;
    return Math.round(Math.min(maxBpm, Math.max(minBpm, n)) * 10) / 10;
  };
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => formatBpm(bpm));
  const inputRef = useRef<HTMLInputElement | null>(null);
  const finishedRef = useRef(false);

  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const onEditingChangeRef = useRef(onEditingChange);
  onEditingChangeRef.current = onEditingChange;

  useEffect(() => {
    if (!editing) {
      setDraft(formatBpm(bpm));
    }
  }, [bpm, editing]);

  const startEdit = () => {
    if (editing) return;
    finishedRef.current = false;
    onEditingChangeRef.current?.(true);
    flushSync(() => {
      setDraft(formatBpm(bpm));
      setEditing(true);
    });
    const el = inputRef.current;
    if (el) {
      el.focus();
      el.select();
      try {
        el.setSelectionRange(0, el.value.length);
      } catch {
        // 忽略部分測試或瀏覽器環境不支援 setSelectionRange 的情況
      }
    }
  };

  const commit = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const parsed = parseInRange(inputRef.current?.value ?? draft);
    if (
      typeof document !== 'undefined' &&
      inputRef.current &&
      document.activeElement === inputRef.current
    ) {
      inputRef.current.blur();
    }
    setEditing(false);
    onEditingChangeRef.current?.(false);
    if (parsed !== null && parsed !== bpm) {
      onCommitRef.current(parsed);
    } else {
      setDraft(formatBpm(bpm));
    }
  };

  const cancel = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setDraft(formatBpm(bpm));
    setEditing(false);
    onEditingChangeRef.current?.(false);
  };

  const commitRef = useRef<() => void>(() => {});
  commitRef.current = commit;

  // iOS：鍵盤上的 ✓／收鍵盤鍵、點輸入框以外的空白處，常常只把鍵盤收起來，
  // 輸入框不會 blur，速度就不會套用。編輯中監看這兩種情況，主動套用。
  useEffect(() => {
    if (!editing) return;
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    let minH = vv ? vv.height : 0;
    let keyboardSeen = false;
    const onVvResize = () => {
      if (!vv) return;
      if (vv.height < minH) minH = vv.height;
      const fullH = window.innerHeight;
      if (fullH - vv.height > 120) keyboardSeen = true;
      // 鍵盤出現過，而且現在高度回升（鍵盤收起）→ 套用
      if (keyboardSeen && vv.height - minH > 120) {
        commitRef.current();
      }
    };
    const onPointerDownOutside = (e: PointerEvent) => {
      const el = inputRef.current;
      if (el && e.target instanceof Node && el.contains(e.target)) return;
      // 輸入框旁的 ✓ 鈕自己在 click 時套用，避免按下時就收掉、放手點到別的鈕
      if (e.target instanceof Element && e.target.closest('[data-bpm-edit]')) {
        return;
      }
      commitRef.current();
    };
    vv?.addEventListener('resize', onVvResize);
    document.addEventListener('pointerdown', onPointerDownOutside, true);
    return () => {
      vv?.removeEventListener('resize', onVvResize);
      document.removeEventListener('pointerdown', onPointerDownOutside, true);
    };
  }, [editing]);

  // 打字停 0.7 秒就先套用（數字在 40–208 內才套用），不必等按 ✓ 或收鍵盤
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;
  const liveTimerRef = useRef<number | null>(null);
  const clearLiveTimer = () => {
    if (liveTimerRef.current !== null) {
      window.clearTimeout(liveTimerRef.current);
      liveTimerRef.current = null;
    }
  };
  useEffect(() => {
    if (!editing) clearLiveTimer();
    return clearLiveTimer;
  }, [editing]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = filterBpmInputChars(e.target.value);
    setDraft(next);
    clearLiveTimer();
    liveTimerRef.current = window.setTimeout(() => {
      liveTimerRef.current = null;
      if (finishedRef.current) return;
      if (!/^\d+(?:\.\d)?$/.test(next)) return;
      const num = Math.round(Number(next) * 10) / 10;
      if (!Number.isFinite(num) || num < minBpm || num > maxBpm) return;
      if (num === bpmRef.current) return;
      onCommitRef.current(num);
    }, 700);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    }
  };

  const handleBlur = () => {
    commit();
  };

  return {
    editing,
    startEdit,
    commit,
    inputProps: {
      ref: inputRef,
      type: 'text' as const,
      inputMode: 'decimal' as const,
      enterKeyHint: 'done' as const,
      value: draft,
      onChange: handleChange,
      onKeyDown: handleKeyDown,
      onBlur: handleBlur,
      'aria-label': '輸入速度（BPM）',
    },
  };
}
