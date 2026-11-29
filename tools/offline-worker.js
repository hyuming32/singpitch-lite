/* eslint-disable no-undef */
/**
 * 判斷 Service Worker fetch 請求的處理類型（純函式，供單元測試驗證）
 * @param {{
 *   method: string;
 *   mode: string;
 *   destination: string;
 *   urlHref: string;
 *   scope: string;
 *   indexUrl: string;
 *   manualPrefix: string;
 *   assetUrls: Set<string>;
 * }} input
 * @returns {'ignore' | 'navigate' | 'asset' | 'manual' | 'legacy-script'}
 */
function classifyFetchRequest(input) {
  if (input.method !== 'GET') return 'ignore';

  const url = new URL(input.urlHref);
  const scopeUrl = new URL(input.scope);
  if (url.origin !== scopeUrl.origin) return 'ignore';

  const scopePathname = scopeUrl.origin + scopeUrl.pathname;
  const indexParsed = new URL(input.indexUrl);
  const indexPathname = indexParsed.origin + indexParsed.pathname;
  const reqPathname = url.origin + url.pathname;

  if (
    input.mode === 'navigate' &&
    (reqPathname === scopePathname || reqPathname === indexPathname)
  ) {
    return 'navigate';
  }
  if (input.assetUrls.has(url.href)) {
    return 'asset';
  }
  if (url.href.startsWith(input.manualPrefix)) {
    return 'manual';
  }
  if (url.href.startsWith(input.scope) && input.destination === 'script') {
    return 'legacy-script';
  }
  return 'ignore';
}

/**
 * 建立 fetch 事件處理器（可注入 caches 與 fetch 以供測試）
 */
function createFetchHandler(deps) {
  return function handleFetch(request) {
    const kind = classifyFetchRequest({
      method: request.method,
      mode: request.mode,
      destination: request.destination,
      urlHref: request.url,
      scope: deps.scope,
      indexUrl: deps.indexUrl,
      manualPrefix: deps.manualPrefix,
      assetUrls: deps.assetUrls,
    });

    if (kind === 'ignore') return null;

    if (kind === 'navigate') {
      return deps.caches
        .open(deps.cacheName)
        .then((cache) => cache.match(deps.indexUrl));
    }

    if (kind === 'asset') {
      return deps.caches
        .open(deps.cacheName)
        .then((cache) => cache.match(request));
    }

    if (kind === 'manual') {
      return deps.caches.open(deps.manualCacheName).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await deps.fetch(request);
        if (response && response.ok) {
          await cache.put(request, response.clone());
        }
        return response;
      });
    }

    // legacy-script：舊視窗可能仍在請求舊版模組，任何快取命中即回傳，否則走網路
    return deps.caches
      .match(request)
      .then((hit) => hit ?? deps.fetch(request));
  };
}

if (typeof globalThis !== 'undefined') {
  globalThis.__SINGPITCH_SW_EXPORTS__ = {
    classifyFetchRequest,
    createFetchHandler,
  };
}

if (
  typeof self !== 'undefined' &&
  typeof RELEASE !== 'undefined' &&
  typeof ASSETS !== 'undefined'
) {
  const scope = self.registration.scope;
  const prefix = 'singpitch-lite-shell:' + scope + ':';
  const cacheName = prefix + RELEASE;
  const manualCacheName = 'singpitch-lite-manual:' + scope;
  const urls = new Set(ASSETS.map((path) => new URL(path, scope).href));
  const indexUrl = new URL('index.html', scope).href;
  const manualPrefix = new URL('manual/', scope).href;

  self.addEventListener('install', (event) => {
    event.waitUntil(
      caches.open(cacheName).then((cache) =>
        cache.addAll(
          [...urls].map((url) => new Request(url, { cache: 'reload' })),
        ),
      ),
    );
  });

  self.addEventListener('message', (event) => {
    if (event.data === 'activate-update') {
      event.waitUntil(self.skipWaiting());
    } else if (event.data === 'get-release') {
      if (event.ports && event.ports[0]) {
        event.ports[0].postMessage(RELEASE);
      } else if (
        event.source &&
        typeof event.source.postMessage === 'function'
      ) {
        event.source.postMessage({ type: 'release', release: RELEASE });
      }
    }
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      self.clients.claim().then(async () => {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((key) => key.startsWith(prefix) && key !== cacheName)
            .map((key) => caches.delete(key)),
        );
      }),
    );
  });

  const handleFetch = createFetchHandler({
    caches,
    fetch: (req) => fetch(req),
    scope,
    indexUrl,
    manualPrefix,
    assetUrls: urls,
    cacheName,
    manualCacheName,
  });

  self.addEventListener('fetch', (event) => {
    const responsePromise = handleFetch(event.request);
    if (responsePromise) {
      event.respondWith(responsePromise);
    }
  });
}
