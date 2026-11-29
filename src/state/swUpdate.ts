export interface SwWorkerLike {
  state: string;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: string, listener: () => void): void;
}

export interface SwRegistrationLike {
  waiting: SwWorkerLike | null;
  installing: SwWorkerLike | null;
  active: SwWorkerLike | null;
  update(): Promise<unknown>;
  addEventListener(type: string, listener: () => void): void;
}

export interface SwContainerLike {
  controller: SwWorkerLike | null;
  register(scriptURL: string): Promise<SwRegistrationLike>;
  addEventListener(type: string, listener: () => void): void;
  ready?: Promise<SwRegistrationLike>;
}

export interface SwUpdateState {
  updateAvailable: boolean;
  release: string;
  /** 等待啟用的新版本 release（查得到時才有） */
  nextRelease?: string;
}

/** release（例：1.0.0-abcdef123456）→ 顯示用版本號（V1.0、V1.0.1） */
export function formatAppVersion(release: string | undefined | null): string {
  if (!release) return '';
  const semver = release.split('-')[0] ?? '';
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(semver);
  if (!m) return release;
  const patch = m[3] ?? '0';
  return patch === '0' ? `V${m[1]}.${m[2]}` : `V${m[1]}.${m[2]}.${patch}`;
}

export interface SwUpdateController {
  init(): Promise<void>;
  applyUpdate(): void;
  getState(): SwUpdateState;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

export interface SwVisibilityDocLike {
  visibilityState: DocumentVisibilityState;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface SwUpdateDeps {
  container?: SwContainerLike;
  doc?: SwVisibilityDocLike;
  reload?: () => void;
  isPlaying?: () => boolean;
  updateIntervalMs?: number;
  defaultRelease?: string;
}

const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

const playbackSources = new Set<'practice' | 'karaoke'>();

/** 更新目前是否有練唱或卡拉OK正在播放（避免播放中自動重新整理） */
export function setPlaybackActive(
  source: 'practice' | 'karaoke',
  active: boolean,
): void {
  if (active) {
    playbackSources.add(source);
  } else {
    playbackSources.delete(source);
  }
}

/** 目前是否有練唱或卡拉OK正在播放 */
export function isPlaybackActive(): boolean {
  return playbackSources.size > 0;
}

function getDefaultRelease(): string {
  return typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__
    ? __APP_VERSION__
    : '0.1.0';
}

function queryWorkerRelease(
  worker: SwWorkerLike | null | undefined,
  onRelease: (release: string) => void,
): void {
  if (!worker || typeof MessageChannel === 'undefined') return;
  try {
    const channel = new MessageChannel();
    channel.port1.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data === 'string' && event.data.trim()) {
        onRelease(event.data.trim());
      }
    };
    worker.postMessage('get-release', [channel.port2]);
  } catch {
    // 忽略跨環境或舊版 worker 傳訊錯誤
  }
}

/** 建立 Service Worker 更新與版本資訊控制器 */
export function createSwUpdateController(
  deps: SwUpdateDeps = {},
): SwUpdateController {
  const container =
    deps.container ??
    (typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? (navigator.serviceWorker as unknown as SwContainerLike)
      : undefined);
  const doc =
    deps.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const reload =
    deps.reload ??
    (() => {
      if (typeof location !== 'undefined') {
        location.reload();
      }
    });
  const isPlaying = deps.isPlaying ?? isPlaybackActive;
  const updateIntervalMs = deps.updateIntervalMs ?? UPDATE_CHECK_INTERVAL_MS;

  let state: SwUpdateState = {
    updateAvailable: false,
    release: deps.defaultRelease ?? getDefaultRelease(),
  };

  let registration: SwRegistrationLike | null = null;
  let userRequestedUpdate = false;
  let reloaded = false;
  let timerId: ReturnType<typeof setInterval> | null = null;
  let visibilityHandler: (() => void) | null = null;
  let initialized = false;
  const listeners = new Set<() => void>();

  function emit(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  function setState(patch: Partial<SwUpdateState>): void {
    const next: SwUpdateState = { ...state, ...patch };
    if (
      next.updateAvailable === state.updateAvailable &&
      next.release === state.release &&
      next.nextRelease === state.nextRelease
    ) {
      return;
    }
    state = next;
    emit();
  }

  function syncUpdateAvailable(): void {
    if (!container || !registration) return;
    // 僅在已有 controller（非首次安裝）且有 waiting worker 時提示更新
    const available = Boolean(registration.waiting && container.controller);
    setState({ updateAvailable: available });
    if (available) {
      queryWorkerRelease(registration.waiting, (rel) => {
        setState({ nextRelease: rel });
      });
    }
  }

  function handleControllerChange(): void {
    if (reloaded) return;
    // 未按更新按鈕（或播放中）時不自動 reload
    if (!userRequestedUpdate) {
      if (isPlaying()) return;
      return;
    }
    reloaded = true;
    reload();
  }

  async function init(): Promise<void> {
    if (initialized || !container) return;
    initialized = true;

    container.addEventListener('controllerchange', handleControllerChange);

    try {
      const reg = await container.register('./sw.js');
      registration = reg;
      syncUpdateAvailable();

      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) {
          syncUpdateAvailable();
          return;
        }
        installing.addEventListener('statechange', () => {
          syncUpdateAvailable();
        });
      });

      queryWorkerRelease(reg.active ?? container.controller, (rel) => {
        setState({ release: rel });
      });

      if (container.ready) {
        void container.ready
          .then((readyReg) => {
            queryWorkerRelease(readyReg.active ?? container.controller, (rel) => {
              setState({ release: rel });
            });
          })
          .catch(() => {});
      }

      if (doc) {
        visibilityHandler = () => {
          if (doc.visibilityState === 'visible') {
            void reg.update().catch(() => {});
          }
        };
        doc.addEventListener('visibilitychange', visibilityHandler);
      }

      timerId = setInterval(() => {
        void reg.update().catch(() => {});
      }, updateIntervalMs);
    } catch {
      // 忽略 Service Worker 註冊失敗（例如不支援的環境）
    }
  }

  function applyUpdate(): void {
    if (!registration?.waiting) return;
    userRequestedUpdate = true;
    registration.waiting.postMessage('activate-update');
  }

  function dispose(): void {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
    if (doc && visibilityHandler) {
      doc.removeEventListener('visibilitychange', visibilityHandler);
      visibilityHandler = null;
    }
  }

  return {
    init,
    applyUpdate,
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose,
  };
}

let sharedController: SwUpdateController | null = null;

/** 取得全域共用的 Service Worker 更新控制器 */
export function getSwUpdateController(): SwUpdateController {
  if (!sharedController) {
    sharedController = createSwUpdateController();
  }
  return sharedController;
}

/** 僅在正式建置環境註冊 Service Worker 並監聽更新 */
export function initServiceWorkerUpdates(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const controller = getSwUpdateController();
  if (document.readyState === 'complete') {
    void controller.init();
  } else {
    window.addEventListener(
      'load',
      () => {
        void controller.init();
      },
      { once: true },
    );
  }
}
