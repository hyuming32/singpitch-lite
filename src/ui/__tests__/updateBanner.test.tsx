import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSwUpdateController,
  type SwContainerLike,
  type SwRegistrationLike,
  type SwWorkerLike,
} from '../../state/swUpdate';
import { UpdateBanner, UpdateBannerView } from '../UpdateBanner';

function createFakeWorker(initialState = 'installed'): SwWorkerLike & {
  fireStateChange: (nextState: string) => void;
  postMessageMock: ReturnType<typeof vi.fn>;
} {
  const listeners = new Set<() => void>();
  const postMessageMock = vi.fn();
  const worker = {
    state: initialState,
    postMessage: postMessageMock,
    postMessageMock,
    addEventListener(type: string, listener: () => void) {
      if (type === 'statechange') listeners.add(listener);
    },
    fireStateChange(nextState: string) {
      worker.state = nextState;
      for (const l of listeners) l();
    },
  };
  return worker;
}

function createFakeSwEnv(hasController: boolean) {
  const regListeners = new Set<() => void>();
  const containerListeners = new Set<() => void>();
  const updateMock = vi.fn(async () => {});

  const registration: SwRegistrationLike & {
    fireUpdateFound: () => void;
    updateMock: typeof updateMock;
  } = {
    waiting: null,
    installing: null,
    active: null,
    update: updateMock,
    updateMock,
    addEventListener(type: string, listener: () => void) {
      if (type === 'updatefound') regListeners.add(listener);
    },
    fireUpdateFound() {
      for (const l of regListeners) l();
    },
  };

  const container: SwContainerLike & {
    fireControllerChange: () => void;
  } = {
    controller: hasController ? createFakeWorker('activated') : null,
    register: vi.fn(async () => registration),
    addEventListener(type: string, listener: () => void) {
      if (type === 'controllerchange') containerListeners.add(listener);
    },
    fireControllerChange() {
      for (const l of containerListeners) l();
    },
  };

  return { registration, container };
}

describe('UpdateBanner 與 Service Worker 更新控制器', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('首次安裝沒有 controller 時不顯示更新提示', async () => {
    const { registration, container } = createFakeSwEnv(false);
    registration.waiting = createFakeWorker('installed');

    const ctrl = createSwUpdateController({
      container,
      reload: vi.fn(),
    });
    await ctrl.init();

    expect(ctrl.getState().updateAvailable).toBe(false);
    const html = renderToStaticMarkup(<UpdateBanner controller={ctrl} />);
    expect(html).toBe('');
    ctrl.dispose();
  });

  it('有 waiting worker 且有 controller 時顯示「有新版本」，按下「更新」送出 activate-update 並只 reload 一次', async () => {
    const { registration, container } = createFakeSwEnv(true);
    const waitingWorker = createFakeWorker('installed');
    registration.waiting = waitingWorker;
    const reload = vi.fn();

    const ctrl = createSwUpdateController({
      container,
      reload,
    });
    await ctrl.init();

    expect(ctrl.getState().updateAvailable).toBe(true);
    const html = renderToStaticMarkup(<UpdateBanner controller={ctrl} />);
    expect(html).toContain('有新版本');
    expect(html).toContain('更新');

    // 點擊「更新」按鈕
    const element = UpdateBannerView({
      visible: ctrl.getState().updateAvailable,
      onUpdate: () => ctrl.applyUpdate(),
    });
    expect(element).not.toBeNull();
    const children = element!.props.children as Array<{
      props?: { onClick?: () => void };
    }>;
    children[1]?.props?.onClick?.();

    expect(waitingWorker.postMessageMock).toHaveBeenCalledWith(
      'activate-update',
    );
    expect(reload).not.toHaveBeenCalled();

    // controllerchange 觸發後只 reload 一次
    container.fireControllerChange();
    container.fireControllerChange();
    expect(reload).toHaveBeenCalledTimes(1);
    ctrl.dispose();
  });

  it('updatefound 安裝完成且播放中時：顯示提示列但不自動 reload', async () => {
    const { registration, container } = createFakeSwEnv(true);
    const reload = vi.fn();
    let playing = true;

    const ctrl = createSwUpdateController({
      container,
      reload,
      isPlaying: () => playing,
    });
    await ctrl.init();
    expect(ctrl.getState().updateAvailable).toBe(false);

    // 模擬新版本下載並進入 installed (waiting)
    const newWorker = createFakeWorker('installing');
    registration.installing = newWorker;
    registration.fireUpdateFound();
    expect(ctrl.getState().updateAvailable).toBe(false);

    registration.waiting = newWorker;
    registration.installing = null;
    newWorker.fireStateChange('installed');
    expect(ctrl.getState().updateAvailable).toBe(true);

    // 播放中若發生 controllerchange（未按更新）不可自動 reload
    container.fireControllerChange();
    expect(reload).not.toHaveBeenCalled();

    playing = false;
    ctrl.dispose();
  });

  it('visibilitychange 回到前景與每 30 分鐘呼叫 registration.update()', async () => {
    const { registration, container } = createFakeSwEnv(true);
    const docListeners = new Set<() => void>();
    const fakeDoc = {
      visibilityState: 'hidden' as DocumentVisibilityState,
      addEventListener(type: string, l: () => void) {
        if (type === 'visibilitychange') docListeners.add(l);
      },
      removeEventListener(type: string, l: () => void) {
        if (type === 'visibilitychange') docListeners.delete(l);
      },
    };

    const ctrl = createSwUpdateController({
      container,
      doc: fakeDoc,
      reload: vi.fn(),
    });
    await ctrl.init();
    expect(registration.updateMock).toHaveBeenCalledTimes(0);

    // 回到前景
    fakeDoc.visibilityState = 'visible';
    for (const l of docListeners) l();
    expect(registration.updateMock).toHaveBeenCalledTimes(1);

    // 經過 30 分鐘
    vi.advanceTimersByTime(30 * 60 * 1000);
    expect(registration.updateMock).toHaveBeenCalledTimes(2);

    ctrl.dispose();
  });
});
