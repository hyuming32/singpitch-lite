import { createHash } from 'node:crypto';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const FORBIDDEN_RE = /\.(?:f2y|zip|mp3|wav|m4a|aac|ogg|flac|karaoke)$/i;
const EXCLUDED_RE = /(?:^manual\/|\.map$|^sw(?:-[^/]+)?\.js$|^\.nojekyll$)/i;

/** 判斷檔案是否為禁止打包進網站的歌曲或音訊檔 */
export function isForbiddenAsset(relativePath) {
  return FORBIDDEN_RE.test(relativePath);
}

/** 判斷檔案是否應排除於預先快取清單之外（如 manual/ 或 .map） */
export function isExcludedAsset(relativePath) {
  return EXCLUDED_RE.test(relativePath);
}

/**
 * 根據檔案清單、SW 樣板與版本號計算離線封裝資訊（純函式，供測試使用）
 * @param {{
 *   entries: Array<{ path: string; content: string | Uint8Array }>;
 *   template: string;
 *   version: string;
 * }} input
 */
export function buildOfflineManifest({ entries, template, version }) {
  const included = [];
  for (const entry of entries) {
    if (isForbiddenAsset(entry.path)) {
      throw new Error(`部署目錄含歌曲或音訊：${entry.path}`);
    }
    if (!isExcludedAsset(entry.path)) {
      included.push(entry);
    }
  }

  included.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const hash = createHash('sha256').update(template);
  const assets = [];
  for (const item of included) {
    assets.push(item.path);
    hash.update(item.path).update(item.content);
  }

  const release = `${version}-${hash.digest('hex').slice(0, 12)}`;
  const workerFilename = `sw-${release}.js`;
  const workerContent =
    `const RELEASE=${JSON.stringify(release)}, ASSETS=${JSON.stringify(assets)};\n` +
    template;
  const entryContent = `importScripts('./${workerFilename}');\n`;

  return {
    release,
    assets,
    workerFilename,
    workerContent,
    entryContent,
  };
}

async function collectFiles(root, prefix = '') {
  const entries = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const relPath = prefix + entry.name;
    if (entry.isDirectory()) {
      // manual/ 改由執行期快取，但仍檢查其中是否誤放禁止檔案
      entries.push(...(await collectFiles(join(root, entry.name), relPath + '/')));
    } else if (isExcludedAsset(relPath) && !isForbiddenAsset(relPath)) {
      // 排除項目不需讀取內容，但保留 path 供 manifest 過濾規則驗證
      entries.push({ path: relPath, content: '' });
    } else {
      entries.push({
        path: relPath,
        content: await readFile(join(root, entry.name)),
      });
    }
  }
  return entries;
}

/** 執行建置後離線 Service Worker 封裝 */
export async function runBuildOffline({
  distDir = 'dist',
  templatePath = 'tools/offline-worker.js',
  packageJsonPath = 'package.json',
} = {}) {
  // 清除先前產生的 sw.js 與 sw-*.js
  for (const entry of await readdir(distDir, { withFileTypes: true })) {
    if (entry.isFile() && /^sw(?:-[^/]+)?\.js$/i.test(entry.name)) {
      await rm(join(distDir, entry.name), { force: true });
    }
  }

  const entries = await collectFiles(distDir);
  const template = await readFile(templatePath, 'utf8');
  const pkg = JSON.parse(await readFile(packageJsonPath, 'utf8'));

  const manifest = buildOfflineManifest({
    entries,
    template,
    version: pkg.version,
  });

  await writeFile(join(distDir, manifest.workerFilename), manifest.workerContent);
  await writeFile(join(distDir, 'sw.js'), manifest.entryContent);
  await writeFile(join(distDir, '.nojekyll'), '');

  console.log(
    `離線封裝 ${manifest.release}：${manifest.assets.length} 個程式資源。`,
  );
  return manifest;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await runBuildOffline();
}
