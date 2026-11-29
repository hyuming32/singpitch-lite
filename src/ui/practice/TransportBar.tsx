import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { SungOctaveShift } from '../../state/midiLibrary';
import {
  BPM_MAX,
  BPM_MIN,
  formatBpm,
  type RepeatsPerKeyOption,
} from '../../state/settings';
import { useBpmEdit } from '../useBpmEdit';
import { useHoldRepeat } from '../useHoldRepeat';
import { computePatternTitleLayout } from './layout';
import { MetronomeIcon } from './MetronomeIcon';

export const PIANO_HINT_STORAGE_KEY = 'singpitch-lite.piano-hint-seen.v1';
const LONG_PRESS_MS = 500;

interface TransportBarProps {
  playing: boolean;
  canPrevKey: boolean;
  canNextKey: boolean;
  hasExercise: boolean;
  patternName: string;
  repeatsPerKey: RepeatsPerKeyOption;
  currentPass: number;
  bpm: number;
  /** 可輸入的最低／最高 BPM（MIDI 依原速 10–150% 換算；省略時用 40–208） */
  bpmMin?: number;
  bpmMax?: number;
  metronome: boolean;
  firstBeat: number;
  transposeOffset: number;
  canTransposeDown: boolean;
  canTransposeUp: boolean;
  boundaryToast: boolean;
  pianoDuringSing: boolean;
  isTablet: boolean;
  isPortrait?: boolean;
  titleHeight?: number;
  height?: number;
  getSec: () => number;
  canScreenshot: boolean;
  onPrevKey: () => void;
  onPlayPause: () => void;
  onScreenshot: () => void;
  onNextKey: () => void;
  onCycleRepeats: () => void;
  onToggleMetronome: () => void;
  onBpmStep: (delta: -1 | 1) => void;
  onBpmChange: (bpm: number) => void;
  /** 舊版長按 BPM 數字回到預設速度；V1.2 起長按改成輸入小數，保留參數相容 */
  onBpmReset?: () => void;
  onBpmEditingChange?: (editing: boolean) => void;
  onTransposeStep: (delta: -1 | 1) => void;
  onTogglePiano: () => void;
  showMixerButton?: boolean;
  mixerOpen?: boolean;
  onToggleMixer?: () => void;
  showSungOctaveButton?: boolean;
  sungOctaveShift?: SungOctaveShift;
  onCycleSungOctave?: () => void;
  showAbLoop?: boolean;
  loopStartBar?: number;
  loopEndBar?: number;
  onToggleLoopA?: () => void;
  onToggleLoopB?: () => void;
  onClearLoopAB?: () => void;
}

/** 格式化移調半音數：0 → "0"、正數加 "+"、負數加 "−" */
export function formatTransposeOffset(offset: number): string {
  if (offset === 0) {
    return '0';
  }
  if (offset > 0) {
    return `+${offset}`;
  }
  return `\u2212${Math.abs(offset)}`;
}

/** 格式化演唱八度位移顯示文字 */
export function formatSungOctaveLabel(shift: SungOctaveShift): string {
  if (shift === 12) return '8va';
  if (shift === -12) return '8vb';
  return '原高';
}

function readPianoHintSeen(): boolean {
  try {
    if (typeof localStorage === 'undefined') {
      return true;
    }
    return localStorage.getItem(PIANO_HINT_STORAGE_KEY) === '1';
  } catch {
    return true;
  }
}

function markPianoHintSeen(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PIANO_HINT_STORAGE_KEY, '1');
    }
  } catch {
    // 忽略私密瀏覽或容量限制錯誤
  }
}

/** 簡潔相機 SVG 圖示 */
function ScreenshotIcon({ isTablet }: { isTablet: boolean }) {
  const size = isTablet ? 22 : 16;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx={12} cy={13} r={4} />
    </svg>
  );
}

/** 底部播放與快捷控制列（v3） */
export function TransportBar({
  playing,
  canPrevKey,
  canNextKey,
  hasExercise,
  patternName,
  repeatsPerKey,
  currentPass,
  bpm,
  bpmMin = BPM_MIN,
  bpmMax = BPM_MAX,
  metronome,
  firstBeat,
  transposeOffset,
  canTransposeDown,
  canTransposeUp,
  boundaryToast,
  pianoDuringSing,
  isTablet,
  isPortrait = false,
  titleHeight = 32,
  height,
  getSec,
  canScreenshot,
  onPrevKey,
  onPlayPause,
  onScreenshot,
  onNextKey,
  onCycleRepeats,
  onToggleMetronome,
  onBpmStep,
  onBpmChange,
  onBpmEditingChange,
  onTransposeStep,
  onTogglePiano,
  showMixerButton = false,
  mixerOpen = false,
  onToggleMixer,
  showSungOctaveButton = false,
  sungOctaveShift = 0,
  onCycleSungOctave,
  showAbLoop = false,
  loopStartBar,
  loopEndBar,
  onToggleLoopA,
  onToggleLoopB,
  onClearLoopAB,
}: TransportBarProps) {
  const [showTransposeTip, setShowTransposeTip] = useState(false);
  const [showPianoHint, setShowPianoHint] = useState(() => !readPianoHintSeen());
  const [centerWidth, setCenterWidth] = useState(0);
  const [bpmArmed, setBpmArmed] = useState(false);

  const centerRef = useRef<HTMLDivElement | null>(null);
  const bpmPressTimerRef = useRef<number | null>(null);
  const bpmLongPressedRef = useRef(false);
  const transposePressTimerRef = useRef<number | null>(null);
  const transposeTipHideTimerRef = useRef<number | null>(null);

  const bpmEdit = useBpmEdit({
    bpm,
    minBpm: bpmMin,
    maxBpm: bpmMax,
    onCommit: onBpmChange,
    onEditingChange: onBpmEditingChange,
  });
  const minusBpmHold = useHoldRepeat({
    onStep: () => onBpmStep(-1),
    disabled: bpm <= bpmMin,
  });
  const plusBpmHold = useHoldRepeat({
    onStep: () => onBpmStep(1),
    disabled: bpm >= bpmMax,
  });

  // 量測播放列中間實際可用寬度（扣除左右 padding），自動調整音型名稱字級
  useEffect(() => {
    const el = centerRef.current;
    if (!el) return;
    const measure = () => {
      const cs =
        typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
      const padX = cs
        ? (parseFloat(cs.paddingLeft) || 0) +
          (parseFloat(cs.paddingRight) || 0)
        : 8;
      setCenterWidth(Math.max(0, el.clientWidth - padX));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isTablet, isPortrait, patternName]);

  const barHeight = height ?? (isTablet ? 64 : isPortrait ? 96 : 30);
  const effectiveTitleBarH = isPortrait ? titleHeight : barHeight;
  const titleLayout = computePatternTitleLayout(
    centerWidth,
    patternName,
    effectiveTitleBarH,
    0.08,
  );

  // 第一次進練唱畫面時顯示「唱的時候鋼琴是否一起彈」提示，4 秒後消失
  useEffect(() => {
    if (!showPianoHint) {
      return;
    }
    markPianoHintSeen();
    const timer = window.setTimeout(() => {
      setShowPianoHint(false);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [showPianoHint]);

  useEffect(() => {
    return () => {
      if (bpmPressTimerRef.current !== null) {
        window.clearTimeout(bpmPressTimerRef.current);
      }
      if (transposePressTimerRef.current !== null) {
        window.clearTimeout(transposePressTimerRef.current);
      }
      if (transposeTipHideTimerRef.current !== null) {
        window.clearTimeout(transposeTipHideTimerRef.current);
      }
    };
  }, []);

  // 節拍器鈕：短按開關節拍器；長按（放手時）開啟小數輸入框。
  // 放手時才 focus，iOS 才會跳出鍵盤（計時器內 focus 不算使用者手勢）。
  function startBpmLongPress() {
    if (bpmEdit.editing) return;
    bpmLongPressedRef.current = false;
    if (bpmPressTimerRef.current !== null) {
      window.clearTimeout(bpmPressTimerRef.current);
    }
    bpmPressTimerRef.current = window.setTimeout(() => {
      bpmPressTimerRef.current = null;
      bpmLongPressedRef.current = true;
      setBpmArmed(true);
    }, LONG_PRESS_MS);
  }

  function cancelBpmLongPress() {
    if (bpmPressTimerRef.current !== null) {
      window.clearTimeout(bpmPressTimerRef.current);
      bpmPressTimerRef.current = null;
    }
  }

  function releaseBpmPress(e: React.PointerEvent) {
    // 觸控改在 touchend 開輸入框（可擋掉 iOS 放手後補發的滑鼠點擊）
    if (e.pointerType === 'touch') return;
    cancelBpmLongPress();
    if (bpmLongPressedRef.current) {
      bpmLongPressedRef.current = false;
      setBpmArmed(false);
      bpmEdit.startEdit();
    }
  }

  function releaseBpmTouch(e: React.TouchEvent) {
    cancelBpmLongPress();
    if (bpmLongPressedRef.current) {
      e.preventDefault();
      bpmLongPressedRef.current = false;
      setBpmArmed(false);
      bpmEdit.startEdit();
    }
  }

  function abortBpmPress() {
    cancelBpmLongPress();
    bpmLongPressedRef.current = false;
    setBpmArmed(false);
  }

  function startTransposeLongPress() {
    if (transposePressTimerRef.current !== null) {
      window.clearTimeout(transposePressTimerRef.current);
    }
    transposePressTimerRef.current = window.setTimeout(() => {
      transposePressTimerRef.current = null;
      setShowTransposeTip(true);
      if (transposeTipHideTimerRef.current !== null) {
        window.clearTimeout(transposeTipHideTimerRef.current);
      }
      transposeTipHideTimerRef.current = window.setTimeout(() => {
        setShowTransposeTip(false);
      }, 2000);
    }, LONG_PRESS_MS);
  }

  function cancelTransposeLongPress() {
    if (transposePressTimerRef.current !== null) {
      window.clearTimeout(transposePressTimerRef.current);
      transposePressTimerRef.current = null;
    }
  }

  const offsetText = formatTransposeOffset(transposeOffset);

  const primaryButtons = (
    <>
      <button
        type="button"
        className="tb-btn tb-btn-nav"
        aria-label="上一調"
        disabled={!hasExercise || !canPrevKey}
        onClick={onPrevKey}
      >
        ⏮
      </button>
      <button
        type="button"
        className="tb-btn tb-btn-primary"
        aria-label={playing ? '暫停' : '播放'}
        disabled={!hasExercise}
        onClick={onPlayPause}
      >
        {playing ? '❚❚' : '▶'}
      </button>
      <button
        type="button"
        className="tb-btn tb-screenshot-btn"
        aria-label="截圖"
        title="截圖"
        disabled={!canScreenshot}
        onClick={onScreenshot}
      >
        <ScreenshotIcon isTablet={isTablet} />
      </button>
      <button
        type="button"
        className="tb-btn tb-btn-nav"
        aria-label="下一調"
        disabled={!hasExercise || !canNextKey}
        onClick={onNextKey}
      >
        ⏭
      </button>
      <button
        type="button"
        className="tb-btn tb-repeat-btn"
        aria-label={
          repeatsPerKey === 'inf'
            ? `每調重複無限次，目前第 ${currentPass} 遍`
            : `每調重複 ${repeatsPerKey} 遍，目前第 ${currentPass} 遍`
        }
        onClick={onCycleRepeats}
      >
        <span className="tb-repeat-icon" aria-hidden="true">
          🔁
        </span>
        <strong className="tb-repeat-count">
          {repeatsPerKey === 'inf' ? '∞' : `×${repeatsPerKey}`}
        </strong>
        <span className="tb-repeat-progress">
          {repeatsPerKey === 'inf'
            ? `第 ${currentPass} 遍`
            : `${currentPass}/${repeatsPerKey}`}
        </span>
      </button>
    </>
  );

  const secondaryControls = (
    <>
      {boundaryToast && (
        <span className="transpose-toast" role="status">
          已到音域邊界
        </span>
      )}

      {/* 節拍器組：− [節拍器＋BPM] ＋；短按開關、長按輸入小數 */}
      <div
        className={`tb-pill-group tb-bpm-group tb-metro-group ${
          metronome ? 'is-on' : 'is-off'
        }`}
      >
        <button
          type="button"
          className="tb-btn tb-step-btn"
          aria-label="降低速度"
          disabled={bpm <= bpmMin}
          onContextMenu={(e) => e.preventDefault()}
          {...minusBpmHold}
        >
          −
        </button>
        {bpmEdit.editing ? (
          <span className="tb-metro-bpm is-editing" data-bpm-edit="">
            <input {...bpmEdit.inputProps} className="tb-bpm-input" />
            <button
              type="button"
              className="tb-bpm-ok"
              aria-label="套用速度"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => bpmEdit.commit()}
            >
              ✓
            </button>
          </span>
        ) : (
          <button
            type="button"
            className={`tb-metro-bpm ${metronome ? 'is-on' : 'is-off'} ${
              bpmArmed ? 'is-armed' : ''
            }`}
            aria-label={`節拍器（${metronome ? '開' : '關'}），速度 ${formatBpm(
              bpm,
            )} BPM；短按開關，長按輸入速度`}
            aria-pressed={metronome}
            title="短按：開關節拍器；長按：輸入速度（可到小數 1 位）"
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={startBpmLongPress}
            onPointerUp={releaseBpmPress}
            onTouchEnd={releaseBpmTouch}
            onPointerLeave={(e) => {
              if (e.pointerType !== 'touch') abortBpmPress();
            }}
            onPointerCancel={abortBpmPress}
            onClick={() => {
              if (bpmLongPressedRef.current) {
                bpmLongPressedRef.current = false;
                return;
              }
              onToggleMetronome();
            }}
          >
            <MetronomeIcon
              bare
              size={isTablet ? 30 : 20}
              enabled={metronome}
              playing={playing}
              bpm={bpm}
              firstBeat={firstBeat}
              isTablet={isTablet}
              getSec={getSec}
              onToggle={onToggleMetronome}
            />
            <strong className="tb-bpm-num">{formatBpm(bpm)}</strong>
          </button>
        )}
        <button
          type="button"
          className="tb-btn tb-step-btn"
          aria-label="提高速度"
          disabled={bpm >= bpmMax}
          onContextMenu={(e) => e.preventDefault()}
          {...plusBpmHold}
        >
          ＋
        </button>
      </div>

      {/* 移調組 */}
      <div className="tb-pill-group tb-transpose-group">
        <button
          type="button"
          className={`tb-btn tb-step-btn ${
            !canTransposeDown ? 'is-boundary' : ''
          }`}
          aria-label="移調降半音"
          aria-disabled={!canTransposeDown}
          onClick={() => onTransposeStep(-1)}
        >
          −
        </button>
        <span
          className="tb-transpose-value"
          onPointerDown={startTransposeLongPress}
          onPointerUp={cancelTransposeLongPress}
          onPointerLeave={cancelTransposeLongPress}
          onPointerCancel={cancelTransposeLongPress}
        >
          {offsetText}
          {showTransposeTip && (
            <span className="tb-tooltip tb-transpose-tip" role="tooltip">
              移調（半音）
            </span>
          )}
        </span>
        <button
          type="button"
          className={`tb-btn tb-step-btn ${
            !canTransposeUp ? 'is-boundary' : ''
          }`}
          aria-label="移調升半音"
          aria-disabled={!canTransposeUp}
          onClick={() => onTransposeStep(1)}
        >
          ＋
        </button>
      </div>

      {/* A–B 段落重複按鈕（僅 MIDI 模式顯示） */}
      {showAbLoop && onToggleLoopA && onToggleLoopB && (
        <div
          className="tb-pill-group tb-ab-group"
          role="group"
          aria-label="A–B 段落重複"
        >
          <button
            type="button"
            className={`tb-btn tb-ab-btn ${loopStartBar !== undefined ? 'is-active' : ''}`}
            aria-label={
              loopStartBar !== undefined
                ? `清除 A 起點（第 ${loopStartBar} 小節）`
                : '設定 A 起點'
            }
            aria-pressed={loopStartBar !== undefined}
            title={
              loopStartBar !== undefined
                ? `A：第 ${loopStartBar} 小節（再按一次清除）`
                : '將目前小節設為 A 起點'
            }
            onClick={onToggleLoopA}
          >
            <span>A</span>
            {loopStartBar !== undefined && (
              <span className="tb-ab-bar">{loopStartBar}</span>
            )}
          </button>
          <button
            type="button"
            className={`tb-btn tb-ab-btn ${loopEndBar !== undefined ? 'is-active' : ''}`}
            aria-label={
              loopEndBar !== undefined
                ? `清除 B 終點（第 ${loopEndBar} 小節）`
                : '設定 B 終點'
            }
            aria-pressed={loopEndBar !== undefined}
            title={
              loopEndBar !== undefined
                ? `B：第 ${loopEndBar} 小節（再按一次清除）`
                : '將目前小節設為 B 終點'
            }
            onClick={onToggleLoopB}
          >
            <span>B</span>
            {loopEndBar !== undefined && (
              <span className="tb-ab-bar">{loopEndBar}</span>
            )}
          </button>
          {loopStartBar !== undefined &&
            loopEndBar !== undefined &&
            onClearLoopAB && (
              <button
                type="button"
                className="tb-btn tb-ab-clear-btn"
                aria-label="清除 A–B"
                title="清除 A–B 重複"
                onClick={onClearLoopAB}
              >
                清除
              </button>
            )}
        </div>
      )}

      {/* 演唱八度位移鈕（僅 MIDI 模式顯示） */}
      {showSungOctaveButton && onCycleSungOctave && (
        <button
          type="button"
          className={`tb-btn tb-sung-octave-btn ${
            sungOctaveShift !== 0 ? 'is-active' : ''
          }`}
          aria-label={`黃線：${formatSungOctaveLabel(sungOctaveShift)}`}
          title="切換黃線演唱八度（原高／8va 唱低八度／8vb 唱高八度）"
          onClick={onCycleSungOctave}
        >
          <span className="tb-sung-prefix">黃線：</span>
          {formatSungOctaveLabel(sungOctaveShift)}
        </button>
      )}

      {/* 混音鈕（僅 MIDI 模式顯示） */}
      {showMixerButton && onToggleMixer && (
        <button
          type="button"
          className={`tb-btn tb-mixer-btn ${mixerOpen ? 'is-active' : ''}`}
          aria-label="混音"
          aria-expanded={mixerOpen}
          onClick={onToggleMixer}
        >
          混音
        </button>
      )}

      {/* 鋼琴指示燈開關 */}
      <div className="tb-piano-wrap">
        {showPianoHint && (
          <button
            type="button"
            className="tb-tooltip tb-piano-hint"
            onClick={() => setShowPianoHint(false)}
          >
            <span className="tb-hint-dot" aria-hidden="true" />
            唱的時候鋼琴是否一起彈
          </button>
        )}
        <button
          type="button"
          className={`tb-btn tb-piano-btn ${pianoDuringSing ? 'is-on' : ''}`}
          aria-label="唱的時候鋼琴一起彈"
          aria-pressed={pianoDuringSing}
          onClick={() => {
            if (showPianoHint) {
              setShowPianoHint(false);
            }
            onTogglePiano();
          }}
        >
          <span className="tb-piano-dot" aria-hidden="true" />
        </button>
      </div>
    </>
  );

  if (isPortrait) {
    return (
      <>
        {/* 5. 音型名稱大字列 32px（自動字級，pointer-events:none） */}
        <div
          className="transport-portrait-title"
          ref={centerRef}
          style={{ height: `${titleHeight}px` }}
        >
          <span
            className={`transport-pattern-title ${titleLayout.ellipsis ? 'is-ellipsis' : ''}`}
            style={{ fontSize: `${titleLayout.fontSize.toFixed(2)}px` }}
            title={patternName}
          >
            {patternName}
          </span>
        </div>

        {/* 6. 直放兩排播放列（48px + 44px） */}
        <footer
          className="transport-bar is-portrait"
          style={{ height: `${barHeight}px` }}
        >
          <div className="transport-portrait-row1">{primaryButtons}</div>
          <div className="transport-portrait-row2">
            <div className="tb-secondary-scroll">{secondaryControls}</div>
          </div>
        </footer>
      </>
    );
  }

  return (
    <footer
      className={`transport-bar ${isTablet ? 'is-tablet' : ''}`}
      style={{ height: `${barHeight}px` }}
    >
      <div className="transport-left">{primaryButtons}</div>

      <div className="transport-center" ref={centerRef}>
        <span
          className={`transport-pattern-title ${titleLayout.ellipsis ? 'is-ellipsis' : ''}`}
          style={{ fontSize: `${titleLayout.fontSize.toFixed(2)}px` }}
          title={patternName}
        >
          {patternName}
        </span>
      </div>

      <div className="transport-right">
        <div className="tb-secondary-scroll">{secondaryControls}</div>
      </div>
    </footer>
  );
}
