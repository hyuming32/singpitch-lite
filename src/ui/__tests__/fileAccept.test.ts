import { describe, expect, it } from 'vitest';
import { resolveFileInputAccept } from '../fileAccept';

describe('resolveFileInputAccept', () => {
  it('iOS（iPhone 與 iPadOS 桌機模式）不設 accept', () => {
    const iphoneEnv = {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15',
      platform: 'iPhone',
      maxTouchPoints: 5,
    };
    const ipadDesktopEnv = {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5,
    };

    expect(resolveFileInputAccept('karaoke', iphoneEnv)).toBeUndefined();
    expect(resolveFileInputAccept('midi', iphoneEnv)).toBeUndefined();
    expect(resolveFileInputAccept('karaoke', ipadDesktopEnv)).toBeUndefined();
    expect(resolveFileInputAccept('midi', ipadDesktopEnv)).toBeUndefined();
  });

  it('Android 與桌面瀏覽器回傳對應的檔案副檔名與 MIME 類型', () => {
    const androidEnv = {
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/125.0.0.0 Mobile Safari/537.36',
      platform: 'Linux armv8l',
      maxTouchPoints: 5,
    };
    const desktopEnv = {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36',
      platform: 'MacIntel',
      maxTouchPoints: 0,
    };

    const expectedKaraoke = '.f2y,.zip,application/zip,application/octet-stream';
    const expectedMidi =
      '.mid,.midi,.kar,.f2y,.zip,audio/midi,audio/x-midi,application/zip,application/octet-stream';

    expect(resolveFileInputAccept('karaoke', androidEnv)).toBe(expectedKaraoke);
    expect(resolveFileInputAccept('midi', androidEnv)).toBe(expectedMidi);
    expect(resolveFileInputAccept('karaoke', desktopEnv)).toBe(expectedKaraoke);
    expect(resolveFileInputAccept('midi', desktopEnv)).toBe(expectedMidi);
  });
});
