import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KaraokePlayer, type SongMode } from '../../audio/karaoke/player';
import { isSongPack } from '../../core/songPack';
import type { LyricDocument } from '../../core/lyrics';
import {
  clampLyricsOffsetSec,
  clampSpeedPercent,
  clampTransposeSemitones,
  clampVolumePercent,
  KARAOKE_SPEED_MAX,
  KARAOKE_SPEED_MIN,
  KARAOKE_SPEED_STEP,
  KARAOKE_TRANSPOSE_MAX,
  KARAOKE_TRANSPOSE_MIN,
  loadKaraokeSongSettings,
  saveKaraokeSongSettings,
  type KaraokeSongSettings,
} from '../../state/karaokeSettings';
import { createLyricsStore, type LyricsStore } from '../../state/lyricsStore';
import { createMidiStore, type MidiStore } from '../../state/midiLibrary';
import { importSongPackBytes } from '../../state/songPackImport';
import {
  createSongPackStore,
  type SongPackLibraryMeta,
  type SongPackStore,
} from '../../state/songPackStore';
import { useOptionalAudioEngine } from '../AudioContext';
import { setPlaybackActive } from '../../state/swUpdate';
import { KaraokeLyricsCanvas } from './KaraokeLyricsCanvas';
import { resolveFileInputAccept } from '../fileAccept';

export interface KaraokePageProps {
  songPackStore?: SongPackStore;
  midiStore?: MidiStore;
  lyricsStore?: LyricsStore;
  initialSongId?: string | null;
  onClearInitialSong?: () => void;
}

interface ActiveKaraokeSong {
  meta: SongPackLibraryMeta;
  lyrics: LyricDocument;
}

interface PerfSnapshot {
  loadTimeMs: number;
  memoryMb: string;
  sampleRate: number;
  underruns: number;
  rawFrame: number;
}

function formatTimeMmSs(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function KaraokePage({
  songPackStore: propSongPackStore,
  midiStore: propMidiStore,
  lyricsStore: propLyricsStore,
  initialSongId,
  onClearInitialSong,
}: KaraokePageProps) {
  const audioEngine = useOptionalAudioEngine();
  const songPackStore = useMemo(
    () => propSongPackStore ?? createSongPackStore(),
    [propSongPackStore],
  );
  const midiStore = useMemo(
    () => propMidiStore ?? createMidiStore(),
    [propMidiStore],
  );
  const lyricsStore = useMemo(
    () => propLyricsStore ?? createLyricsStore(),
    [propLyricsStore],
  );

  const [songs, setSongs] = useState<SongPackLibraryMeta[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [listNotice, setListNotice] = useState<string | null>(null);

  const [activeSong, setActiveSong] = useState<ActiveKaraokeSong | null>(null);
  const [loadingTrackMsg, setLoadingTrackMsg] = useState<string | null>(null);
  const [loadingProgress, setLoadingProgress] = useState<number>(0);

  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    setPlaybackActive('karaoke', isPlaying);
    return () => {
      setPlaybackActive('karaoke', false);
    };
  }, [isPlaying]);
  const [durationSec, setDurationSec] = useState(0);
  const [songSettings, setSongSettings] = useState<KaraokeSongSettings | null>(
    null,
  );
  const [perfOpen, setPerfOpen] = useState(false);
  const [perfSnap, setPerfSnap] = useState<PerfSnapshot | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const playerRef = useRef<KaraokePlayer | null>(null);
  const loadSeqRef = useRef(0);
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const lyricsCanvasRef = useRef<KaraokeLyricsCanvas | null>(null);
  const seekInputRef = useRef<HTMLInputElement | null>(null);
  const elapsedElRef = useRef<HTMLSpanElement | null>(null);
  const isSeekingRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const settingsRef = useRef<KaraokeSongSettings | null>(null);
  const activeSongRef = useRef<ActiveKaraokeSong | null>(null);
  const perfOpenRef = useRef(false);
  const lastPerfUpdateRef = useRef(0);

  settingsRef.current = songSettings;
  activeSongRef.current = activeSong;
  perfOpenRef.current = perfOpen;

  const releaseWakeLock = useCallback(async () => {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    if (lock) {
      try {
        await lock.release();
      } catch {
        // 忽略 WakeLock 釋放錯誤
      }
    }
  }, []);

  const requestWakeLock = useCallback(async () => {
    if (
      typeof navigator === 'undefined' ||
      !('wakeLock' in navigator) ||
      !navigator.wakeLock?.request
    ) {
      return;
    }
    if (wakeLockRef.current) return;
    try {
      wakeLockRef.current = await navigator.wakeLock.request('screen');
    } catch {
      // 忽略 WakeLock 請求失敗（如省電模式或不支援）
    }
  }, []);

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const closePlayer = useCallback(async () => {
    stopRaf();
    await releaseWakeLock();
    const p = playerRef.current;
    playerRef.current = null;
    setIsPlaying(false);
    setDurationSec(0);
    if (p) {
      await p.close();
    }
  }, [releaseWakeLock, stopRaf]);

  const refreshList = useCallback(async () => {
    setLoadingList(true);
    try {
      const list = await songPackStore.list();
      setSongs(list);
    } catch (err) {
      setListError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingList(false);
    }
  }, [songPackStore]);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  const drawFrame = useCallback(() => {
    const player = playerRef.current;
    const song = activeSongRef.current;
    const st = settingsRef.current;
    if (!player || !song || !st) return;

    const nowTime = player.time;
    const dur = player.duration;

    if (elapsedElRef.current) {
      elapsedElRef.current.textContent = formatTimeMmSs(nowTime);
    }
    if (seekInputRef.current && !isSeekingRef.current && dur > 0) {
      seekInputRef.current.value = String(
        Math.round((nowTime / dur) * 1000),
      );
    }

    lyricsCanvasRef.current?.draw({
      lines: song.lyrics.lines,
      timeSec: nowTime,
      offsetSec: st.lyricsOffsetSec,
      showZhuyin: song.lyrics.display?.zhuyin ?? true,
      showNeutral: song.lyrics.display?.neutralTone ?? true,
    });

    if (player.ended) {
      setIsPlaying(false);
      void releaseWakeLock();
    }

    if (perfOpenRef.current) {
      const nowMs = performance.now();
      if (nowMs - lastPerfUpdateRef.current >= 250) {
        lastPerfUpdateRef.current = nowMs;
        const diag = player.audioDiagnostics;
        setPerfSnap({
          loadTimeMs: Math.round(player.loadTimeMs),
          memoryMb: (player.estimatedMemoryBytes / 1024 / 1024).toFixed(1),
          sampleRate: diag.sampleRate,
          underruns: diag.underruns,
          rawFrame: player.rawFrame,
        });
      }
    }
  }, [releaseWakeLock]);

  const startRaf = useCallback(() => {
    stopRaf();
    if (typeof document !== 'undefined' && document.hidden) return;
    const loop = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        rafRef.current = null;
        return;
      }
      drawFrame();
      if (playerRef.current?.isPlaying) {
        rafRef.current = requestAnimationFrame(loop);
      } else {
        rafRef.current = null;
      }
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [drawFrame, stopRaf]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) {
        stopRaf();
      } else if (playerRef.current?.isPlaying) {
        startRaf();
      } else {
        drawFrame();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [drawFrame, startRaf, stopRaf]);

  // 離開卡拉OK 頁時務必 close() 釋放記憶體與 AudioContext
  useEffect(() => {
    return () => {
      loadSeqRef.current += 1;
      lyricsCanvasRef.current?.destroy();
      lyricsCanvasRef.current = null;
      void closePlayer();
    };
  }, [closePlayer]);

  // 掛載 / 卸載字幕 Canvas
  useEffect(() => {
    const el = canvasElRef.current;
    if (!activeSong || !el) {
      lyricsCanvasRef.current?.destroy();
      lyricsCanvasRef.current = null;
      return;
    }
    const lc = new KaraokeLyricsCanvas(el, () => drawFrame());
    lyricsCanvasRef.current = lc;
    drawFrame();
    return () => {
      lc.destroy();
      if (lyricsCanvasRef.current === lc) {
        lyricsCanvasRef.current = null;
      }
    };
  }, [activeSong, drawFrame]);

  const openSong = useCallback(
    async (songId: string) => {
      const seq = ++loadSeqRef.current;
      setListError(null);
      setListNotice(null);
      setConfirmDeleteId(null);
      audioEngine?.stop();
      await closePlayer();

      let nextPlayer: KaraokePlayer | null = null;
      try {
        const entry = await songPackStore.get(songId);
        if (seq !== loadSeqRef.current) return;
        if (!entry) {
          setListError('找不到該歌曲包，可能已被刪除。');
          return;
        }

        nextPlayer = new KaraokePlayer();
        await nextPlayer.init();
        if (seq !== loadSeqRef.current) {
          await nextPlayer.close();
          return;
        }

        const tracks: readonly [
          'vocal' | 'music' | 'original',
          string,
          Blob,
        ][] = [
          ['vocal', '人聲', entry.vocalBlob],
          ['music', '伴奏', entry.musicBlob],
          ['original', '原曲', entry.originalBlob],
        ];

        for (let i = 0; i < tracks.length; i++) {
          const [kind, label, blob] = tracks[i]!;
          setLoadingProgress(i);
          setLoadingTrackMsg(
            `正在解碼${label}音軌（${i + 1}/${tracks.length}）…`,
          );
          const buf = await blob.arrayBuffer();
          if (seq !== loadSeqRef.current) {
            await nextPlayer.close();
            return;
          }
          await nextPlayer.load(kind, buf);
          if (seq !== loadSeqRef.current) {
            await nextPlayer.close();
            return;
          }
          setLoadingProgress(i + 1);
        }

        const saved = loadKaraokeSongSettings(entry.id);
        nextPlayer.setMode(saved.mode);
        nextPlayer.setVolumes(saved.vocalVolume / 100, saved.musicVolume / 100);
        nextPlayer.setPractice(saved.transposeSemitones, saved.speedPercent / 100);
        nextPlayer.setMaster(1);

        playerRef.current = nextPlayer;
        setSongSettings(saved);
        setDurationSec(nextPlayer.duration);
        setActiveSong({
          meta: {
            id: entry.id,
            version: entry.version,
            title: entry.title,
            artist: entry.artist,
            durationSec: entry.durationSec,
            hasMidi: entry.hasMidi,
            hasCover: entry.hasCover,
            importedAt: entry.importedAt,
          },
          lyrics: entry.lyrics,
        });
        setPerfSnap({
          loadTimeMs: Math.round(nextPlayer.loadTimeMs),
          memoryMb: (nextPlayer.estimatedMemoryBytes / 1024 / 1024).toFixed(1),
          sampleRate: nextPlayer.audioDiagnostics.sampleRate,
          underruns: nextPlayer.audioDiagnostics.underruns,
          rawFrame: 0,
        });
      } catch (err) {
        if (nextPlayer) {
          await nextPlayer.close();
        }
        if (seq !== loadSeqRef.current) return;
        setActiveSong(null);
        setSongSettings(null);
        setListError(err instanceof Error ? err.message : '無法載入歌曲');
      } finally {
        if (seq === loadSeqRef.current) {
          setLoadingTrackMsg(null);
        }
      }
    },
    [audioEngine, closePlayer, songPackStore],
  );

  // 若從 MidiPage 跳轉指定 initialSongId，自動開啟該首歌
  useEffect(() => {
    if (!initialSongId) return;
    onClearInitialSong?.();
    void openSong(initialSongId);
  }, [initialSongId, onClearInitialSong, openSong]);

  const handleBackToList = async () => {
    loadSeqRef.current += 1;
    await closePlayer();
    setActiveSong(null);
    setSongSettings(null);
  };

  const handleTogglePlay = async () => {
    const player = playerRef.current;
    if (!player) return;
    if (player.isPlaying) {
      player.pause();
      setIsPlaying(false);
      stopRaf();
      await releaseWakeLock();
      drawFrame();
    } else {
      audioEngine?.stop();
      await player.play();
      setIsPlaying(true);
      await requestWakeLock();
      startRaf();
    }
  };

  const updateSongSettings = (patch: Partial<KaraokeSongSettings>) => {
    if (!activeSong || !songSettings) return;
    const next: KaraokeSongSettings = {
      mode: patch.mode ?? songSettings.mode,
      vocalVolume:
        patch.vocalVolume !== undefined
          ? clampVolumePercent(patch.vocalVolume, songSettings.vocalVolume)
          : songSettings.vocalVolume,
      musicVolume:
        patch.musicVolume !== undefined
          ? clampVolumePercent(patch.musicVolume, songSettings.musicVolume)
          : songSettings.musicVolume,
      transposeSemitones:
        patch.transposeSemitones !== undefined
          ? clampTransposeSemitones(patch.transposeSemitones)
          : songSettings.transposeSemitones,
      speedPercent:
        patch.speedPercent !== undefined
          ? clampSpeedPercent(patch.speedPercent)
          : songSettings.speedPercent,
      lyricsOffsetSec:
        patch.lyricsOffsetSec !== undefined
          ? clampLyricsOffsetSec(patch.lyricsOffsetSec)
          : songSettings.lyricsOffsetSec,
    };

    setSongSettings(next);
    saveKaraokeSongSettings(activeSong.meta.id, next);

    const player = playerRef.current;
    if (player) {
      if (patch.mode !== undefined) {
        player.setMode(next.mode);
      }
      if (patch.vocalVolume !== undefined || patch.musicVolume !== undefined) {
        player.setVolumes(next.vocalVolume / 100, next.musicVolume / 100);
      }
      if (
        patch.transposeSemitones !== undefined ||
        patch.speedPercent !== undefined
      ) {
        player.setPractice(next.transposeSemitones, next.speedPercent / 100);
      }
    }
    drawFrame();
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setListError(null);
    setListNotice(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!isSongPack(bytes)) {
        setListError('請選擇 .f2y 或 .karaoke.zip 歌曲包檔案。');
        return;
      }
      const res = await importSongPackBytes(bytes, {
        songPackStore,
        midiStore,
        lyricsStore,
      });
      if (res.cancelled) return;
      await refreshList();
      setListNotice(`已匯入「${res.pack.song.title}」`);
    } catch (err) {
      setListError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteSong = async (id: string) => {
    await songPackStore.delete(id);
    setConfirmDeleteId(null);
    await refreshList();
  };

  if (loadingTrackMsg) {
    return (
      <div className="karaoke-page karaoke-loading" role="status">
        <p className="karaoke-loading-text">{loadingTrackMsg}</p>
        <progress
          className="karaoke-loading-progress"
          max={3}
          value={loadingProgress}
        />
      </div>
    );
  }

  if (activeSong && songSettings) {
    const offsetLabel =
      songSettings.lyricsOffsetSec > 0
        ? `+${songSettings.lyricsOffsetSec.toFixed(1)} 秒`
        : songSettings.lyricsOffsetSec < 0
          ? `−${Math.abs(songSettings.lyricsOffsetSec).toFixed(1)} 秒`
          : '0.0 秒';

    return (
      <div className="karaoke-page karaoke-player-view">
        <header className="karaoke-player-header">
          <button
            type="button"
            className="karaoke-back-btn"
            onClick={() => void handleBackToList()}
          >
            ← 曲庫
          </button>
          <div className="karaoke-song-heading">
            <h2 className="karaoke-song-title">{activeSong.meta.title}</h2>
            {activeSong.meta.artist && (
              <span className="karaoke-song-artist">
                {activeSong.meta.artist}
              </span>
            )}
          </div>
        </header>

        <div className="karaoke-stage">
          <canvas
            ref={canvasElRef}
            className="karaoke-lyrics-canvas"
            aria-label="卡拉OK 字幕"
          />
        </div>

        <div className="karaoke-side">
        <section className="karaoke-transport" aria-label="播放控制">
          <div className="karaoke-seek-row">
            <span ref={elapsedElRef} className="karaoke-time">
              0:00
            </span>
            <input
              ref={seekInputRef}
              type="range"
              className="karaoke-seek-slider"
              aria-label="播放進度"
              min={0}
              max={1000}
              defaultValue={0}
              onPointerDown={() => {
                isSeekingRef.current = true;
              }}
              onPointerUp={() => {
                isSeekingRef.current = false;
              }}
              onChange={(e) => {
                const player = playerRef.current;
                if (!player || durationSec <= 0) return;
                const sec = (Number(e.target.value) / 1000) * durationSec;
                player.seek(sec);
                if (elapsedElRef.current) {
                  elapsedElRef.current.textContent = formatTimeMmSs(sec);
                }
                drawFrame();
              }}
            />
            <span className="karaoke-time">{formatTimeMmSs(durationSec)}</span>
          </div>

          <div className="karaoke-play-row">
            <button
              type="button"
              className="karaoke-play-btn"
              onClick={() => void handleTogglePlay()}
            >
              {isPlaying ? '⏸ 暫停' : '▶ 播放'}
            </button>
            <div className="karaoke-mode-switch" role="group" aria-label="音軌模式">
              {(
                [
                  ['stems', '伴奏＋人聲'],
                  ['original', '原曲'],
                ] as [SongMode, string][]
              ).map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
                  className={`karaoke-mode-btn ${songSettings.mode === modeKey ? 'is-active' : ''}`}
                  onClick={() => updateSongSettings({ mode: modeKey })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="karaoke-controls-grid" aria-label="混音與練習調整">
          {songSettings.mode === 'stems' && (
            <>
              <label className="karaoke-slider-field">
                <span>
                  人聲音量 <strong>{songSettings.vocalVolume}%</strong>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={songSettings.vocalVolume}
                  onChange={(e) =>
                    updateSongSettings({ vocalVolume: Number(e.target.value) })
                  }
                />
              </label>
              <label className="karaoke-slider-field">
                <span>
                  伴奏音量 <strong>{songSettings.musicVolume}%</strong>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={songSettings.musicVolume}
                  onChange={(e) =>
                    updateSongSettings({ musicVolume: Number(e.target.value) })
                  }
                />
              </label>
            </>
          )}

          <label className="karaoke-slider-field">
            <span>
              移調{' '}
              <strong>
                {songSettings.transposeSemitones > 0
                  ? `+${songSettings.transposeSemitones}`
                  : songSettings.transposeSemitones}{' '}
                半音
              </strong>
            </span>
            <input
              type="range"
              min={KARAOKE_TRANSPOSE_MIN}
              max={KARAOKE_TRANSPOSE_MAX}
              step={1}
              value={songSettings.transposeSemitones}
              onChange={(e) =>
                updateSongSettings({
                  transposeSemitones: Number(e.target.value),
                })
              }
            />
          </label>

          <label className="karaoke-slider-field">
            <span>
              速度 <strong>{songSettings.speedPercent}%</strong>
            </span>
            <input
              type="range"
              min={KARAOKE_SPEED_MIN}
              max={KARAOKE_SPEED_MAX}
              step={KARAOKE_SPEED_STEP}
              value={songSettings.speedPercent}
              onChange={(e) =>
                updateSongSettings({ speedPercent: Number(e.target.value) })
              }
            />
          </label>

          <div className="karaoke-offset-row">
            <span>
              字幕偏移 <strong>{offsetLabel}</strong>
            </span>
            <div className="karaoke-offset-actions">
              <button
                type="button"
                className="karaoke-step-btn"
                aria-label="字幕延後 0.1 秒"
                onClick={() =>
                  updateSongSettings({
                    lyricsOffsetSec: songSettings.lyricsOffsetSec - 0.1,
                  })
                }
              >
                −0.1
              </button>
              <button
                type="button"
                className="karaoke-step-btn"
                onClick={() => updateSongSettings({ lyricsOffsetSec: 0 })}
              >
                歸零
              </button>
              <button
                type="button"
                className="karaoke-step-btn"
                aria-label="字幕提前 0.1 秒"
                onClick={() =>
                  updateSongSettings({
                    lyricsOffsetSec: songSettings.lyricsOffsetSec + 0.1,
                  })
                }
              >
                +0.1
              </button>
            </div>
          </div>
        </section>

        <details
          className="karaoke-perf-details"
          open={perfOpen}
          onToggle={(e) => setPerfOpen((e.currentTarget as HTMLDetailsElement).open)}
        >
          <summary>效能</summary>
          {perfSnap && (
            <dl className="karaoke-perf-grid">
              <div>
                <dt>載入時間</dt>
                <dd>{perfSnap.loadTimeMs} ms</dd>
              </div>
              <div>
                <dt>估計記憶體</dt>
                <dd>{perfSnap.memoryMb} MB</dd>
              </div>
              <div>
                <dt>取樣率</dt>
                <dd>{perfSnap.sampleRate} Hz</dd>
              </div>
              <div>
                <dt>Underruns</dt>
                <dd>{perfSnap.underruns}</dd>
              </div>
              <div>
                <dt>取樣位置</dt>
                <dd>{perfSnap.rawFrame}</dd>
              </div>
            </dl>
          )}
        </details>
        </div>
      </div>
    );
  }

  return (
    <div className="karaoke-page karaoke-library-view">
      <div className="karaoke-library-header">
        <div>
          <h2>卡拉OK 曲庫</h2>
          <p className="karaoke-library-sub">
            {songs.length} 首歌曲包（僅存於本機）
          </p>
        </div>
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept={resolveFileInputAccept('karaoke')}
            className="midi-file-input"
            aria-label="匯入歌曲包檔案"
            onChange={handleImportFile}
          />
          <button
            type="button"
            className="midi-import-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            ＋ 匯入歌曲包
          </button>
        </div>
      </div>

      {listNotice && (
        <p className="midi-notice-warn" role="status">
          {listNotice}
        </p>
      )}
      {listError && (
        <p className="midi-notice-error" role="alert">
          {listError}
        </p>
      )}

      {loadingList ? (
        <p className="midi-empty-text">載入中…</p>
      ) : songs.length === 0 ? (
        <p className="midi-empty-text">在 MIDI 頁匯入 .f2y 歌曲包</p>
      ) : (
        <ul className="karaoke-song-list">
          {songs.map((song) => {
            const isConfirming = confirmDeleteId === song.id;
            return (
              <li key={song.id} className="karaoke-song-item">
                <button
                  type="button"
                  className="karaoke-song-open"
                  onClick={() => void openSong(song.id)}
                >
                  <span className="karaoke-song-item-title">{song.title}</span>
                  <span className="karaoke-song-item-meta">
                    {song.artist ? `${song.artist} · ` : ''}
                    {formatTimeMmSs(song.durationSec)} ·{' '}
                    {song.hasMidi ? '含旋律 MIDI' : '無旋律 MIDI'}
                  </span>
                </button>
                <div className="midi-item-actions">
                  {isConfirming ? (
                    <>
                      <button
                        type="button"
                        className="midi-del-confirm-btn"
                        onClick={() => void handleDeleteSong(song.id)}
                      >
                        確認刪除
                      </button>
                      <button
                        type="button"
                        className="midi-del-cancel-btn"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="midi-del-btn"
                      aria-label={`刪除 ${song.title}`}
                      onClick={() => setConfirmDeleteId(song.id)}
                    >
                      刪除
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
