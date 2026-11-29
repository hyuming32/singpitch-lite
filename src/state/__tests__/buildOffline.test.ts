import { describe, expect, it } from 'vitest';
import {
  buildOfflineManifest,
  isExcludedAsset,
  isForbiddenAsset,
  // @ts-expect-error build-offline.mjs 為 Node 建置腳本（無 .d.ts）
} from '../../../tools/build-offline.mjs';

describe('tools/build-offline 離線封裝邏輯', () => {
  it('正確計算 release、排序 ASSETS 並排除 manual/ 與 .map 檔', () => {
    const template = '// sw template\n';
    const result = buildOfflineManifest({
      version: '0.1.0',
      template,
      entries: [
        { path: 'assets/app.js', content: 'console.log(1);' },
        { path: 'assets/app.js.map', content: '{"version":3}' },
        { path: 'index.html', content: '<html></html>' },
        { path: 'manual/guide.pdf', content: 'pdf-bytes' },
        { path: 'manual/images/step1.png', content: 'png-bytes' },
        { path: 'assets/karaoke.worklet.js', content: 'worklet' },
        { path: 'sw.js', content: 'old' },
        { path: 'sw-0.1.0-000000000000.js', content: 'old' },
      ],
    });

    expect(result.release).toMatch(/^0\.1\.0-[0-9a-f]{12}$/);
    expect(result.assets).toEqual([
      'assets/app.js',
      'assets/karaoke.worklet.js',
      'index.html',
    ]);
    expect(result.workerFilename).toBe(`sw-${result.release}.js`);
    expect(result.workerContent).toContain(
      `const RELEASE=${JSON.stringify(result.release)}, ASSETS=${JSON.stringify(result.assets)};\n`,
    );
    expect(result.workerContent).toContain(template);
    expect(result.entryContent).toBe(
      `importScripts('./sw-${result.release}.js');\n`,
    );
  });

  it('資源內容或樣板變動時會產生不同的 release hash', () => {
    const a = buildOfflineManifest({
      version: '0.1.0',
      template: 'v1',
      entries: [{ path: 'index.html', content: 'hello' }],
    });
    const b = buildOfflineManifest({
      version: '0.1.0',
      template: 'v1',
      entries: [{ path: 'index.html', content: 'hello!' }],
    });
    const c = buildOfflineManifest({
      version: '0.1.0',
      template: 'v2',
      entries: [{ path: 'index.html', content: 'hello' }],
    });

    expect(a.release).not.toBe(b.release);
    expect(a.release).not.toBe(c.release);
  });

  it('遇到 .f2y、.zip 或音訊檔時報錯中止', () => {
    const forbidden = [
      'songs/demo.f2y',
      'songs/pack.zip',
      'audio/backing.mp3',
      'audio/vocal.wav',
      'audio/track.m4a',
      'audio/sample.karaoke',
    ];

    for (const path of forbidden) {
      expect(isForbiddenAsset(path)).toBe(true);
      expect(() =>
        buildOfflineManifest({
          version: '0.1.0',
          template: '',
          entries: [
            { path: 'index.html', content: 'ok' },
            { path, content: 'bad' },
          ],
        }),
      ).toThrow(/部署目錄含歌曲或音訊/);
    }

    expect(isExcludedAsset('manual/test.pdf')).toBe(true);
    expect(isExcludedAsset('assets/main.js.map')).toBe(true);
    expect(isExcludedAsset('index.html')).toBe(false);
  });
});
