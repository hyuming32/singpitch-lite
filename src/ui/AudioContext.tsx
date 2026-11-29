import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { AudioEngine } from '../audio/engine';
import { setPlaybackActive } from '../state/swUpdate';

const AudioEngineContext = createContext<AudioEngine | null>(null);

/** 全域單例 AudioEngine 提供者 */
export function AudioProvider({ children }: { children: ReactNode }) {
  const engineRef = useRef<AudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new AudioEngine();
  }

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const unsubPos = engine.onPosition((_sec, playing) => {
      setPlaybackActive('practice', playing);
    });
    const unsubEnd = engine.onEnded(() => {
      setPlaybackActive('practice', false);
    });
    return () => {
      unsubPos();
      unsubEnd();
      setPlaybackActive('practice', false);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  return (
    <AudioEngineContext.Provider value={engineRef.current}>
      {children}
    </AudioEngineContext.Provider>
  );
}

/** 取得全域 AudioEngine 實例 */
export function useAudioEngine(): AudioEngine {
  const engine = useContext(AudioEngineContext);
  if (!engine) {
    throw new Error('useAudioEngine 必須在 AudioProvider 內使用');
  }
  return engine;
}

/** 安全取得全域 AudioEngine 實例（無 AudioProvider 時回傳 null，供獨立測試使用） */
export function useOptionalAudioEngine(): AudioEngine | null {
  return useContext(AudioEngineContext);
}
