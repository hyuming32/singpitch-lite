import { useEffect, useMemo, useState } from 'react';
import { buildExercise } from '../core/exercise';
import { parseJianpu, type PatternMeter } from '../core/patterns';
import {
  checkBars,
  CUSTOM_NAME_MAX,
  CUSTOM_TIP_MAX,
  SUGGESTED_BPM_MAX,
  SUGGESTED_BPM_MIN,
  type CustomPatternDraft,
} from '../state/customPatterns';
import {
  resolveVoiceDisplay,
  type PracticeSettings,
} from '../state/settings';
import { useAudioEngine } from './AudioContext';
import { applyKeypadKey, lastNoteState, type KeypadKey } from './jianpuKeypad';
import { JianpuLine } from './JianpuLine';
import { buildJianpuTokens } from './miniStaffData';
import { MiniStaff } from './MiniStaff';

export type PatternEditorMode = 'new' | 'edit' | 'copy';

interface PatternEditorSheetProps {
  mode: PatternEditorMode;
  initial: CustomPatternDraft;
  settings: PracticeSettings;
  onCancel: () => void;
  onSave: (draft: CustomPatternDraft) => void;
  /** 只有編輯「我的」圖案時才有 */
  onDelete?: () => void;
}

const METERS: readonly PatternMeter[] = ['4/4', '3/4', '2/4', '6/8'];

const TITLES: Record<PatternEditorMode, string> = {
  new: '新增圖案',
  edit: '編輯圖案',
  copy: '複製並編輯',
};

interface KeyDef {
  key: KeypadKey;
  label: string;
  hint?: string;
  wide?: boolean;
}

const DIGIT_KEYS: KeyDef[] = [
  { key: '1', label: '1' },
  { key: '2', label: '2' },
  { key: '3', label: '3' },
  { key: '4', label: '4' },
  { key: '5', label: '5' },
  { key: '6', label: '6' },
  { key: '7', label: '7' },
  { key: '0', label: '0', hint: '休止' },
];

const MOD_KEYS: KeyDef[] = [
  { key: 'octUp', label: '高 ˙', hint: '高八度' },
  { key: 'octDown', label: '低 .', hint: '低八度' },
  { key: 'sharp', label: '♯', hint: '升' },
  { key: 'flat', label: '♭', hint: '降' },
  { key: 'eighth', label: '_', hint: '8分／16分' },
  { key: 'dot', label: '·', hint: '附點' },
  { key: 'extend', label: '−', hint: '延長一拍' },
  { key: 'breath', label: '∨', hint: '換氣' },
  { key: 'bar', label: '|', hint: '小節線' },
  { key: 'backspace', label: '⌫', hint: '刪除' },
];

/** 自訂圖案編輯器：簡譜鍵盤＋文字框、即時預覽、小節拍數檢查、試聽 */
export function PatternEditorSheet({
  mode,
  initial,
  settings,
  onCancel,
  onSave,
  onDelete,
}: PatternEditorSheetProps) {
  const engine = useAudioEngine();
  const [draft, setDraft] = useState<CustomPatternDraft>(initial);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [bpmText, setBpmText] = useState(
    initial.suggestedBpm !== null ? String(initial.suggestedBpm) : '',
  );

  const update = (patch: Partial<CustomPatternDraft>) =>
    setDraft((d) => ({ ...d, ...patch }));

  useEffect(() => {
    const unsubEnd = engine.onEnded(() => setPreviewPlaying(false));
    return () => {
      unsubEnd();
      engine.stop();
    };
  }, [engine]);

  // 解析：錯誤訊息、預覽記號、小節檢查、能不能建立練習
  const analysis = useMemo(() => {
    const text = draft.jianpu.trim();
    if (!text) {
      return { error: null as string | null, empty: true, tokens: null, bars: [] };
    }
    try {
      const parsed = parseJianpu(text);
      if (!parsed.events.some((e) => e.semitone !== null)) {
        return { error: '至少要有一個音', empty: false, tokens: null, bars: [] };
      }
      // 用很寬的音域試建一次，順便檢查和弦寫法
      buildExercise(
        { jianpu: text, chords: draft.chords || 'I', meter: draft.meter, pickup: draft.pickup, id: 'x', name: 'x', category: 'x' },
        { startTonic: 60, low: 0, high: 127, bpm: 100, phrasing: true, countInBeats: 0 },
      );
      return {
        error: null,
        empty: false,
        tokens: buildJianpuTokens({ jianpu: text }),
        bars: checkBars(text, draft.meter, draft.pickup),
      };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : String(err),
        empty: false,
        tokens: null,
        bars: [],
      };
    }
  }, [draft.jianpu, draft.chords, draft.meter, draft.pickup]);

  const noteState = lastNoteState(draft.jianpu);
  const canSave = !analysis.empty && analysis.error === null;

  function press(key: KeypadKey) {
    update({ jianpu: applyKeypadKey(draft.jianpu, key) });
  }

  function commitBpmText(text: string) {
    setBpmText(text);
    const t = text.trim();
    if (!t) {
      update({ suggestedBpm: null });
      return;
    }
    const n = Number(t);
    if (Number.isFinite(n) && n >= SUGGESTED_BPM_MIN && n <= SUGGESTED_BPM_MAX) {
      update({ suggestedBpm: Math.round(n * 10) / 10 });
    }
  }

  function stepBpm(delta: number) {
    const base = draft.suggestedBpm ?? settings.bpm;
    const next = Math.min(SUGGESTED_BPM_MAX, Math.max(SUGGESTED_BPM_MIN, Math.round(base + delta)));
    setBpmText(String(next));
    update({ suggestedBpm: next });
  }

  async function togglePreview() {
    if (previewPlaying) {
      engine.stop();
      setPreviewPlaying(false);
      return;
    }
    if (!canSave) {
      return;
    }
    try {
      const ex = buildExercise(
        {
          id: 'preview',
          name: draft.name,
          category: '我的',
          jianpu: draft.jianpu.trim(),
          chords: draft.chords || 'I',
          meter: draft.meter,
          pickup: draft.pickup,
        },
        {
          startTonic: settings.startTonic,
          low: 0,
          high: 127,
          bpm: draft.suggestedBpm ?? settings.bpm,
          repeats: 1,
          articulation: settings.articulation,
          transpose: 'fixed',
          cadence: 'off',
          countInBeats: 4,
          mode: 'follow',
          phrasing: true,
          displayTranspose: resolveVoiceDisplay(settings).pitchShift,
        },
      );
      await engine.unlock();
      await engine.init();
      await engine.unlock();
      engine.setA4(settings.a4);
      engine.load(ex, {
        pianoDuringSing: true,
        pad: false,
        click: true,
        voiceForGlide: true,
      });
      engine.play();
      setPreviewPlaying(true);
    } catch {
      setPreviewPlaying(false);
    }
  }

  function handleSave() {
    if (!canSave) return;
    engine.stop();
    onSave({
      ...draft,
      name: draft.name.trim() || '我的圖案',
      jianpu: draft.jianpu.trim(),
      chords: draft.chords.trim() || 'I',
      tip: draft.tip.trim(),
    });
  }

  return (
    <div className="pe-backdrop" role="dialog" aria-modal="true" aria-label={TITLES[mode]}>
      <div className="pe-sheet">
        <header className="pe-header">
          <button type="button" className="pe-btn pe-btn-ghost" onClick={onCancel}>
            取消
          </button>
          <h2 className="pe-title">{TITLES[mode]}</h2>
          <button
            type="button"
            className="pe-btn pe-btn-primary"
            disabled={!canSave}
            onClick={handleSave}
          >
            儲存
          </button>
        </header>

        <div className="pe-body">
          <label className="pe-field">
            <span className="pe-label">名稱</span>
            <input
              className="pe-input"
              value={draft.name}
              maxLength={CUSTOM_NAME_MAX}
              placeholder="我的圖案"
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>

          {/* 預覽 */}
          <div className={`pe-preview ${analysis.error ? 'has-error' : ''}`}>
            {analysis.tokens ? (
              <>
                <div className="pe-preview-jianpu">
                  <JianpuLine tokens={analysis.tokens} />
                </div>
                <div className="pe-preview-staff">
                  <MiniStaff pattern={{ jianpu: draft.jianpu.trim() }} />
                </div>
              </>
            ) : (
              <p className="pe-preview-empty">
                {analysis.empty ? '用下面的鍵盤點音符，或直接在文字框輸入簡譜' : ''}
              </p>
            )}
            {analysis.error && <p className="pe-error">{analysis.error}</p>}
            {analysis.bars.map((b) => (
              <p key={b.bar} className="pe-warn">
                第 {b.bar} 小節是 {formatBeats(b.beats)} 拍（應該 {formatBeats(b.expected)} 拍）
              </p>
            ))}
          </div>

          <label className="pe-field">
            <span className="pe-label">簡譜</span>
            <textarea
              className="pe-input pe-jianpu-text"
              rows={2}
              value={draft.jianpu}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              placeholder="1_ 2_ 3_ 4_ 5 0 | 5_ 4_ 3_ 2_ 1 0"
              onChange={(e) => update({ jianpu: e.target.value })}
            />
            <span className="pe-help">
              _ 8分 · . 附點 · - 延長 · 0 休止 · v 換氣 · | 小節 · ' 高八度 · , 低八度 · # b 升降 · ~ 滑音
            </span>
          </label>

          {/* 簡譜鍵盤 */}
          <div className="pe-keypad" aria-label="簡譜鍵盤">
            <div className="pe-keys pe-keys-digits">
              {DIGIT_KEYS.map((k) => (
                <button
                  key={k.key}
                  type="button"
                  className="pe-key pe-key-digit"
                  onClick={() => press(k.key)}
                  aria-label={k.hint ?? k.label}
                >
                  {k.label}
                  {k.hint && <small>{k.hint}</small>}
                </button>
              ))}
            </div>
            <div className="pe-keys pe-keys-mods">
              {MOD_KEYS.map((k) => {
                const active =
                  (k.key === 'eighth' && (noteState?.eighth ?? 0) > 0) ||
                  (k.key === 'dot' && noteState?.dotted) ||
                  (k.key === 'sharp' && noteState?.sharp) ||
                  (k.key === 'flat' && noteState?.flat);
                return (
                  <button
                    key={k.key}
                    type="button"
                    className={`pe-key ${active ? 'is-active' : ''}`}
                    onClick={() => press(k.key)}
                    aria-label={k.hint ?? k.label}
                  >
                    {k.key === 'eighth' && noteState?.eighth === 2 ? '__' : k.label}
                    {k.hint && <small>{k.hint}</small>}
                  </button>
                );
              })}
            </div>
            <p className="pe-help">升降、八度、8分、附點都是改「最後一個音」；8分鍵再按一次變 16 分。</p>
          </div>

          <div className="setting-row">
            <span className="setting-label">拍號</span>
            <div className="segmented-group">
              {METERS.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`seg-btn ${draft.meter === m ? 'is-active' : ''}`}
                  onClick={() => update({ meter: m })}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className="setting-row">
            <span className="setting-label">弱起</span>
            <div className="pe-stepper">
              <button
                type="button"
                className="pe-step-btn"
                aria-label="減少弱起拍數"
                onClick={() => update({ pickup: Math.max(0, draft.pickup - 0.5) })}
              >
                −
              </button>
              <span className="pe-step-value">
                {draft.pickup > 0 ? `${formatBeats(draft.pickup)} 拍` : '無'}
              </span>
              <button
                type="button"
                className="pe-step-btn"
                aria-label="增加弱起拍數"
                onClick={() => update({ pickup: Math.min(4, draft.pickup + 0.5) })}
              >
                ＋
              </button>
            </div>
          </div>

          <div className="setting-row">
            <span className="setting-label">建議速度</span>
            <div className="pe-stepper">
              <button
                type="button"
                className="pe-step-btn"
                aria-label="建議速度減 1"
                onClick={() => stepBpm(-1)}
              >
                −
              </button>
              <input
                className="pe-input pe-bpm-input"
                inputMode="decimal"
                placeholder="不指定"
                value={bpmText}
                onChange={(e) => commitBpmText(e.target.value)}
              />
              <button
                type="button"
                className="pe-step-btn"
                aria-label="建議速度加 1"
                onClick={() => stepBpm(1)}
              >
                ＋
              </button>
              {draft.suggestedBpm !== null && (
                <button
                  type="button"
                  className="pe-btn pe-btn-ghost pe-clear-bpm"
                  onClick={() => commitBpmText('')}
                >
                  清除
                </button>
              )}
            </div>
          </div>
          <p className="pe-help pe-help-indent">
            {draft.meter === '6/8' ? '6/8 以附點四分音符為一拍。' : ''}
            選這個圖案時會自動把速度設成建議速度；留空就沿用目前速度。
          </p>

          <label className="pe-field">
            <span className="pe-label">和弦</span>
            <input
              className="pe-input"
              value={draft.chords}
              placeholder="I"
              spellCheck={false}
              autoCapitalize="off"
              onChange={(e) => update({ chords: e.target.value })}
            />
            <span className="pe-help">和弦墊底用，空白分開平均分配，例：I IV V I（小調用 i）</span>
          </label>

          <label className="pe-field">
            <span className="pe-label">說明</span>
            <textarea
              className="pe-input"
              rows={2}
              maxLength={CUSTOM_TIP_MAX}
              value={draft.tip}
              placeholder="（選填）練習重點，會顯示在卡片上"
              onChange={(e) => update({ tip: e.target.value })}
            />
          </label>
        </div>

        <footer className="pe-footer">
          <button
            type="button"
            className="pe-btn"
            disabled={!canSave && !previewPlaying}
            onClick={togglePreview}
          >
            {previewPlaying ? '■ 停止' : '▶ 試聽'}
          </button>
          {onDelete && (
            <button
              type="button"
              className="pe-btn pe-btn-danger"
              onClick={() => {
                if (confirmDelete) {
                  engine.stop();
                  onDelete();
                } else {
                  setConfirmDelete(true);
                }
              }}
            >
              {confirmDelete ? '再按一次刪除' : '刪除'}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

function formatBeats(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}
