import { isIosDevice, type IosInstallHintEnv } from './practice/iosInstallHint';

export type FileAcceptKind = 'karaoke' | 'midi';

const FILE_ACCEPT_MAP: Record<FileAcceptKind, string> = {
  karaoke: '.f2y,.zip,application/zip,application/octet-stream',
  midi: '.mid,.midi,.kar,.f2y,.zip,audio/midi,audio/x-midi,application/zip,application/octet-stream',
};

/** 依裝置平台與匯入類型決定 `<input type="file">` 的 accept 屬性（iOS 不設以免限制選檔） */
export function resolveFileInputAccept(
  kind: FileAcceptKind,
  env?: Pick<IosInstallHintEnv, 'userAgent' | 'platform' | 'maxTouchPoints'>,
): string | undefined {
  if (isIosDevice(env)) {
    return undefined;
  }
  return FILE_ACCEPT_MAP[kind];
}
