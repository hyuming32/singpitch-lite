import {
  forwardRef,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  computeKaraokeLyricTicks,
  findKaraokePreviewLyric,
  formatKaraokeTime,
  seekRatioToSongSec,
  songSecToDisplaySec,
  songSecToSeekRatio,
} from '../../core/karaokeSeek';
import type { LyricLine } from '../../core/lyrics';

export interface KaraokeSeekBarHandle {
  /** 由播放迴圈（drawFrame）同步目前歌曲秒數，拖動期間不覆蓋預覽位置 */
  setLiveTime: (songSec: number) => void;
}

export interface KaraokeSeekBarProps {
  /** 歌曲總長度（歌曲原速秒數） */
  durationSec: number;
  /** 初始或外部受控的歌曲秒數（可選，主要由 setLiveTime 更新） */
  timeSec?: number;
  /** 播放速度百分比（例如 80、100、120） */
  speedPercent: number;
  /** 字幕偏移秒數 */
  lyricsOffsetSec: number;
  /** 歌詞行陣列 */
  lines: readonly LyricLine[];
  /** 放手或鍵盤跳轉時觸發，傳入精確歌曲秒數 */
  onSeek: (songSec: number) => void;
  /** 額外樣式類別 */
  className?: string;
}

/** 卡拉OK 時間軌：支援歌詞行起點刻度、拖動預覽歌詞泡泡、變速時間換算與放手跳轉 */
export const KaraokeSeekBar = forwardRef<
  KaraokeSeekBarHandle,
  KaraokeSeekBarProps
>(function KaraokeSeekBar(
  {
    durationSec,
    timeSec = 0,
    speedPercent,
    lyricsOffsetSec,
    lines,
    onSeek,
    className = '',
  },
  ref,
) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const elapsedRef = useRef<HTMLSpanElement | null>(null);

  const dragPointerIdRef = useRef<number | null>(null);
  const dragRatioRef = useRef<number | null>(null);
  const liveTimeRef = useRef<number>(timeSec);
  const [dragRatio, setDragRatio] = useState<number | null>(null);

  // 若外部傳入 timeSec 且目前未在拖動，同步作為初始／基準時間
  if (dragRatio === null && timeSec !== liveTimeRef.current && timeSec > 0) {
    liveTimeRef.current = timeSec;
  }

  const totalDisplaySec = songSecToDisplaySec(durationSec, speedPercent);

  useImperativeHandle(
    ref,
    () => ({
      setLiveTime(songSec: number) {
        liveTimeRef.current = songSec;
        // 拖動中不回拉拇指與預覽時間
        if (dragRatioRef.current !== null) return;

        const ratio = songSecToSeekRatio(songSec, durationSec);
        const pct = `${(ratio * 100).toFixed(2)}%`;
        const dispSec = songSecToDisplaySec(songSec, speedPercent);
        const dispText = formatKaraokeTime(dispSec);

        if (fillRef.current) {
          fillRef.current.style.width = pct;
        }
        if (thumbRef.current) {
          thumbRef.current.style.left = pct;
        }
        if (elapsedRef.current) {
          elapsedRef.current.textContent = dispText;
        }
        if (trackRef.current) {
          trackRef.current.setAttribute(
            'aria-valuenow',
            String(Math.round(dispSec)),
          );
          trackRef.current.setAttribute(
            'aria-valuetext',
            `${dispText} / ${formatKaraokeTime(totalDisplaySec)}`,
          );
        }
      },
    }),
    [durationSec, speedPercent, totalDisplaySec],
  );

  const liveRatio = songSecToSeekRatio(liveTimeRef.current, durationSec);
  const effectiveRatio = dragRatio ?? liveRatio;
  const effectiveSongSec = seekRatioToSongSec(effectiveRatio, durationSec);
  const effectiveDisplaySec = songSecToDisplaySec(
    effectiveSongSec,
    speedPercent,
  );
  const effectiveDisplayText = formatKaraokeTime(effectiveDisplaySec);
  const totalDisplayText = formatKaraokeTime(totalDisplaySec);

  const previewLyric = useMemo(() => {
    if (dragRatio === null) return null;
    return findKaraokePreviewLyric(lines, effectiveSongSec, lyricsOffsetSec);
  }, [dragRatio, lines, effectiveSongSec, lyricsOffsetSec]);

  const lyricTicks = useMemo(
    () => computeKaraokeLyricTicks(lines, durationSec, lyricsOffsetSec),
    [lines, durationSec, lyricsOffsetSec],
  );

  function computeRatioFromClientX(clientX: number): number {
    const el = trackRef.current;
    if (!el) return effectiveRatio;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (durationSec <= 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 忽略部分環境不支援 setPointerCapture
    }
    dragPointerIdRef.current = e.pointerId;
    const nextRatio = computeRatioFromClientX(e.clientX);
    dragRatioRef.current = nextRatio;
    setDragRatio(nextRatio);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (dragPointerIdRef.current !== e.pointerId) return;
    const nextRatio = computeRatioFromClientX(e.clientX);
    dragRatioRef.current = nextRatio;
    setDragRatio(nextRatio);
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (dragPointerIdRef.current !== e.pointerId) return;
    dragPointerIdRef.current = null;
    const finalRatio =
      dragRatioRef.current ?? computeRatioFromClientX(e.clientX);
    dragRatioRef.current = null;
    setDragRatio(null);

    const targetSongSec = seekRatioToSongSec(finalRatio, durationSec);
    liveTimeRef.current = targetSongSec;
    onSeek(targetSongSec);
  }

  function handlePointerCancel(e: React.PointerEvent<HTMLDivElement>) {
    if (dragPointerIdRef.current !== e.pointerId) return;
    dragPointerIdRef.current = null;
    dragRatioRef.current = null;
    setDragRatio(null);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (durationSec <= 0) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 5 : -5;
    const nextSongSec = Math.max(
      0,
      Math.min(durationSec, liveTimeRef.current + delta),
    );
    liveTimeRef.current = nextSongSec;
    onSeek(nextSongSec);
  }

  const pct = `${(effectiveRatio * 100).toFixed(2)}%`;

  return (
    <div
      className={`karaoke-seek-bar ${dragRatio !== null ? 'is-dragging' : ''} ${className}`.trim()}
    >
      <span ref={elapsedRef} className="karaoke-time">
        {effectiveDisplayText}
      </span>

      <div
        ref={trackRef}
        className="karaoke-seek-track-wrap"
        role="slider"
        tabIndex={0}
        aria-label="播放進度"
        aria-valuemin={0}
        aria-valuemax={Math.round(totalDisplaySec)}
        aria-valuenow={Math.round(effectiveDisplaySec)}
        aria-valuetext={`${effectiveDisplayText} / ${totalDisplayText}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onKeyDown={handleKeyDown}
      >
        {dragRatio !== null && (
          <div
            className="karaoke-seek-tooltip"
            style={{ left: pct }}
            role="status"
          >
            <span className="karaoke-seek-tooltip-time">
              {effectiveDisplayText}
            </span>
            {previewLyric && (
              <>
                {previewLyric.tag && (
                  <span className="karaoke-seek-tooltip-tag">
                    {previewLyric.tag}
                  </span>
                )}
                <span className="karaoke-seek-tooltip-lyric">
                  {previewLyric.text}
                </span>
              </>
            )}
          </div>
        )}

        <div className="karaoke-seek-rail">
          {lyricTicks.map((tickRatio, idx) => (
            <span
              key={`kltick-${idx}`}
              className="karaoke-seek-lyric-tick"
              style={{ left: `${(tickRatio * 100).toFixed(2)}%` }}
              aria-hidden="true"
            />
          ))}
          <div
            ref={fillRef}
            className="karaoke-seek-fill"
            style={{ width: pct }}
          />
        </div>

        <div
          ref={thumbRef}
          className="karaoke-seek-thumb"
          style={{ left: pct }}
          aria-hidden="true"
        />
      </div>

      <span className="karaoke-time">{totalDisplayText}</span>
    </div>
  );
});
