import { describe, expect, it, vi } from 'vitest';
import '../../../tools/offline-worker.js';

interface SwTestExports {
  classifyFetchRequest: (input: {
    method: string;
    mode: string;
    destination: string;
    urlHref: string;
    scope: string;
    indexUrl: string;
    manualPrefix: string;
    assetUrls: Set<string>;
  }) => 'ignore' | 'navigate' | 'asset' | 'manual' | 'legacy-script';
  createFetchHandler: (deps: {
    caches: {
      open: (name: string) => Promise<{
        match: (req: unknown) => Promise<Response | undefined>;
        put: (req: unknown, res: Response) => Promise<void>;
      }>;
      match: (req: unknown) => Promise<Response | undefined>;
    };
    fetch: (req: unknown) => Promise<Response>;
    scope: string;
    indexUrl: string;
    manualPrefix: string;
    assetUrls: Set<string>;
    cacheName: string;
    manualCacheName: string;
  }) => (request: {
    method: string;
    mode: string;
    destination: string;
    url: string;
  }) => Promise<Response | undefined> | null;
}

const swExports = (
  globalThis as unknown as { __SINGPITCH_SW_EXPORTS__: SwTestExports }
).__SINGPITCH_SW_EXPORTS__;

const SCOPE = 'https://example.com/singpitch/';
const INDEX_URL = 'https://example.com/singpitch/index.html';
const MANUAL_PREFIX = 'https://example.com/singpitch/manual/';
const ASSET_URLS = new Set([
  INDEX_URL,
  'https://example.com/singpitch/assets/main-abc.js',
  'https://example.com/singpitch/assets/style.css',
]);

describe('tools/offline-worker fetch 路由邏輯', () => {
  it('正確分類導覽、資源、manual、舊模組與跨網域請求', () => {
    expect(
      swExports.classifyFetchRequest({
        method: 'GET',
        mode: 'navigate',
        destination: 'document',
        urlHref: SCOPE,
        scope: SCOPE,
        indexUrl: INDEX_URL,
        manualPrefix: MANUAL_PREFIX,
        assetUrls: ASSET_URLS,
      }),
    ).toBe('navigate');

    expect(
      swExports.classifyFetchRequest({
        method: 'GET',
        mode: 'navigate',
        destination: 'document',
        urlHref: `${INDEX_URL}#/karaoke`,
        scope: SCOPE,
        indexUrl: INDEX_URL,
        manualPrefix: MANUAL_PREFIX,
        assetUrls: ASSET_URLS,
      }),
    ).toBe('navigate');

    expect(
      swExports.classifyFetchRequest({
        method: 'GET',
        mode: 'cors',
        destination: 'script',
        urlHref: 'https://example.com/singpitch/assets/main-abc.js',
        scope: SCOPE,
        indexUrl: INDEX_URL,
        manualPrefix: MANUAL_PREFIX,
        assetUrls: ASSET_URLS,
      }),
    ).toBe('asset');

    expect(
      swExports.classifyFetchRequest({
        method: 'GET',
        mode: 'no-cors',
        destination: 'image',
        urlHref: 'https://example.com/singpitch/manual/guide.pdf',
        scope: SCOPE,
        indexUrl: INDEX_URL,
        manualPrefix: MANUAL_PREFIX,
        assetUrls: ASSET_URLS,
      }),
    ).toBe('manual');

    expect(
      swExports.classifyFetchRequest({
        method: 'GET',
        mode: 'cors',
        destination: 'script',
        urlHref: 'https://example.com/singpitch/assets/old-chunk-xyz.js',
        scope: SCOPE,
        indexUrl: INDEX_URL,
        manualPrefix: MANUAL_PREFIX,
        assetUrls: ASSET_URLS,
      }),
    ).toBe('legacy-script');

    expect(
      swExports.classifyFetchRequest({
        method: 'GET',
        mode: 'cors',
        destination: 'script',
        urlHref: 'https://cdn.other.com/lib.js',
        scope: SCOPE,
        indexUrl: INDEX_URL,
        manualPrefix: MANUAL_PREFIX,
        assetUrls: ASSET_URLS,
      }),
    ).toBe('ignore');

    expect(
      swExports.classifyFetchRequest({
        method: 'POST',
        mode: 'cors',
        destination: 'empty',
        urlHref: 'https://example.com/singpitch/api',
        scope: SCOPE,
        indexUrl: INDEX_URL,
        manualPrefix: MANUAL_PREFIX,
        assetUrls: ASSET_URLS,
      }),
    ).toBe('ignore');
  });

  it('manual 走 cache-first 獨立快取，舊模組先查快取再走網路，跨網域回傳 null', async () => {
    const shellCache = {
      match: vi.fn(async (req: unknown) =>
        req === INDEX_URL ? new Response('index-html') : new Response('asset'),
      ),
      put: vi.fn(async () => {}),
    };
    const manualStore = new Map<string, Response>();
    const manualCache = {
      match: vi.fn(async (req: unknown) => {
        const key = (req as { url: string }).url;
        return manualStore.get(key);
      }),
      put: vi.fn(async (req: unknown, res: Response) => {
        const key = (req as { url: string }).url;
        manualStore.set(key, res);
      }),
    };
    const cachesMock = {
      open: vi.fn(async (name: string) =>
        name.includes('manual') ? manualCache : shellCache,
      ),
      match: vi.fn(async (req: unknown) => {
        const key = (req as { url: string }).url;
        if (key.endsWith('/cached-old.js')) return new Response('old-cached-js');
        return undefined;
      }),
    };
    const fetchMock = vi.fn(async (req: unknown) => {
      const key = (req as { url: string }).url;
      return new Response(`net:${key}`, { status: 200 });
    });

    const handleFetch = swExports.createFetchHandler({
      caches: cachesMock,
      fetch: fetchMock,
      scope: SCOPE,
      indexUrl: INDEX_URL,
      manualPrefix: MANUAL_PREFIX,
      assetUrls: ASSET_URLS,
      cacheName: `singpitch-lite-shell:${SCOPE}:0.1.0-abc`,
      manualCacheName: `singpitch-lite-manual:${SCOPE}`,
    });

    // 導覽命中目前版本 index.html
    const navRes = await handleFetch({
      method: 'GET',
      mode: 'navigate',
      destination: 'document',
      url: SCOPE,
    });
    expect(await navRes?.text()).toBe('index-html');

    // manual 第一次未命中 -> fetch 並寫入 manual 快取；第二次直接命中快取
    const manualReq = {
      method: 'GET',
      mode: 'cors',
      destination: 'document',
      url: `${MANUAL_PREFIX}guide.pdf`,
    };
    const m1 = await handleFetch(manualReq);
    expect(await m1?.text()).toBe(`net:${MANUAL_PREFIX}guide.pdf`);
    expect(manualCache.put).toHaveBeenCalledTimes(1);

    const m2 = await handleFetch(manualReq);
    expect(m2).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 舊版 script：有快取回快取，沒快取走網路
    const legacyHit = await handleFetch({
      method: 'GET',
      mode: 'cors',
      destination: 'script',
      url: `${SCOPE}assets/cached-old.js`,
    });
    expect(await legacyHit?.text()).toBe('old-cached-js');

    const legacyMiss = await handleFetch({
      method: 'GET',
      mode: 'cors',
      destination: 'script',
      url: `${SCOPE}assets/uncached-old.js`,
    });
    expect(await legacyMiss?.text()).toBe(`net:${SCOPE}assets/uncached-old.js`);

    // 跨網域不處理
    const crossOrigin = handleFetch({
      method: 'GET',
      mode: 'cors',
      destination: 'script',
      url: 'https://other.example.com/a.js',
    });
    expect(crossOrigin).toBeNull();
  });
});
