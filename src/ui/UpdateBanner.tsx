import { useSyncExternalStore } from 'react';
import {
  formatAppVersion,
  getSwUpdateController,
  type SwUpdateController,
} from '../state/swUpdate';

export interface UpdateBannerProps {
  /** 可選注入控制器（供單元測試使用），預設使用全域單例 */
  controller?: SwUpdateController;
}

/** 純展示層更新提示列，方便無 Hook 環境獨立測試 */
export function UpdateBannerView({
  visible,
  onUpdate,
  nextRelease,
}: {
  visible: boolean;
  onUpdate: () => void;
  nextRelease?: string;
}) {
  const nextVersion = formatAppVersion(nextRelease);
  if (!visible) {
    return null;
  }

  return (
    <div className="update-banner" role="status" aria-live="polite">
      <span className="update-banner-text">
        {nextVersion ? `有新版本 ${nextVersion}` : '有新版本'}
      </span>
      <button type="button" className="update-banner-btn" onClick={onUpdate}>
        更新
      </button>
    </div>
  );
}

/** 底部新版更新提示列：偵測到新版本等待啟用時顯示「有新版本」與「更新」按鈕 */
export function UpdateBanner({ controller }: UpdateBannerProps) {
  const ctrl = controller ?? getSwUpdateController();
  const state = useSyncExternalStore(
    ctrl.subscribe,
    ctrl.getState,
    ctrl.getState,
  );

  return (
    <UpdateBannerView
      visible={state.updateAvailable}
      nextRelease={state.nextRelease}
      onUpdate={() => ctrl.applyUpdate()}
    />
  );
}
