// 构建后检查：产物里每个站内链接、资源地址都能在 doc_build 里找到对应文件，锚点在目标页存在。
// 判断规则与 GitHub Pages 一致：/x/ 找 x/index.html；/x 找 x、x.html 或 x/index.html；文件名区分大小写。
// 地址来源：HTML 的 href / src / srcset、CSS 的 url()、JS 里写死的 static 地址；
// 另外按图片清单核对每张图的三档文件（放大用的原尺寸图由 JS 拼出，HTML 里看不到），并核对搜索索引文件。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { statExact, type DirCache } from './exact-path.ts';

export const BASE = '/my-learning-lessons/';

/** 默认的图片清单：构建前的图片脚本生成，记录每张图的名字与可用宽度 */
export const DEFAULT_MANIFEST = fileURLToPath(
  new URL('../theme/Figure/image-manifest.json', import.meta.url),
);

export interface LinkRef {
  /** 地址出现在哪个文件，相对产物根目录 */
  page: string;
  /** 地址原文 */
  url: string;
  /** 来源：HTML 属性名，或 css-url、js、image-manifest、search-index */
  attr: string;
}

export interface LinkProblem extends LinkRef {
  reason: string;
}

/** 从 HTML 里取出 href、src、srcset 里的地址；srcset 按逗号拆开，只取地址部分 */
export function extractLinks(html: string, page: string): LinkRef[] {
  const refs: LinkRef[] = [];
  const attrPattern = /\s(href|src|srcset)\s*=\s*("([^"]*)"|'([^']*)')/gi;
  for (const match of html.matchAll(attrPattern)) {
    const attr = (match[1] ?? '').toLowerCase();
    const value = decodeEntities(match[3] ?? match[4] ?? '');
    const urls =
      attr === 'srcset'
        ? value
            .split(',')
            .map((part) => part.trim().split(/\s+/)[0] ?? '')
            .filter(Boolean)
        : [value];
    for (const url of urls) refs.push({ page, url, attr });
  }
  return refs;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/** 页面里所有可作为锚点目标的 id 与 name */
export function extractAnchors(html: string): Set<string> {
  const ids = new Set<string>();
  for (const match of html.matchAll(/\s(?:id|name)\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    ids.add(decodeEntities(match[2] ?? match[3] ?? ''));
  }
  return ids;
}

/** CSS 里 url() 引用的地址，去掉引号；内联数据不算 */
export function extractCssUrls(css: string, file: string): LinkRef[] {
  const refs: LinkRef[] = [];
  for (const match of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]*))\s*\)/gi)) {
    const url = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (url && !url.startsWith('data:') && !url.startsWith('#')) {
      refs.push({ page: file, url, attr: 'css-url' });
    }
  }
  return refs;
}

/** JS 里写死的 static 资源地址；带模板插值的是运行时拼接的，无法静态核对，跳过 */
export function extractJsStaticUrls(js: string, file: string): LinkRef[] {
  const refs: LinkRef[] = [];
  const pattern = new RegExp(`${BASE.replace(/\//g, '\\/')}static\\/[^"'\`\\s)]*`, 'g');
  for (const match of js.matchAll(pattern)) {
    const url = match[0];
    if (url.includes('${') || url.endsWith('/')) continue;
    refs.push({ page: file, url, attr: 'js' });
  }
  return refs;
}

/** 不归本站检查的地址：外站、协议链接、内联数据 */
function isExternal(url: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url);
}

/** 把页面上的地址解析成站内路径（以 / 开头、不含 base）；不在 base 下的绝对路径返回 null */
export function toSitePath(url: string, page: string): string | null {
  const pageUrl = `${BASE}${page.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '')}`;
  const absolute = new URL(url, `http://site${pageUrl}`).pathname;
  if (!absolute.startsWith(BASE)) return null;
  return `/${absolute.slice(BASE.length)}`;
}

/** 按 GitHub Pages 的规则找站内路径对应的文件，逐段比对大小写；找不到返回 null */
export function resolveFile(root: string, sitePath: string, cache?: DirCache): string | null {
  const decoded = decodeURIComponent(sitePath);
  const relative = decoded.replace(/^\//, '');
  const candidates = decoded.endsWith('/')
    ? [path.join(relative, 'index.html')]
    : [relative, `${relative}.html`, path.join(relative, 'index.html')];
  const found = candidates.find((candidate) => statExact(root, candidate, cache)?.isFile());
  return found === undefined ? null : path.join(root, found);
}

function listFiles(dir: string, extension: string, root: string = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(full, extension, root);
    return entry.name.endsWith(extension)
      ? [path.relative(root, full).split(path.sep).join('/')]
      : [];
  });
}

/**
 * 图片清单里每张图在产物里应有的文件：正文两档 + 放大用的原尺寸档，与 lesson-utils 的 figureSources 对应。
 * 清单不存在时返回 null。
 */
export function manifestImageRefs(manifestPath: string): LinkRef[] | null {
  if (!existsSync(manifestPath)) return null;
  const page = path.basename(manifestPath);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
  return Object.keys(manifest).flatMap((name) =>
    [`${name}.800.webp`, `${name}.1600.webp`, `${name}.webp`].map((file) => ({
      page,
      url: `${BASE}images/${file}`,
      attr: 'image-manifest',
    })),
  );
}

/**
 * 前端按 searchIndexHash 拼出搜索索引地址：static/search_index[.版本][.语言].<哈希>.json。
 * 从 JS 里取出哈希表逐个核对；一个都找不到说明框架写法变了，按失败处理。
 */
export function searchIndexRefs(jsFiles: readonly { file: string; content: string }[]): LinkRef[] {
  const refs: LinkRef[] = [];
  const seen = new Set<string>();
  for (const { file, content } of jsFiles) {
    for (const match of content.matchAll(/"([^"#]*)###([^"#]*)":"([0-9a-f]{6,})"/g)) {
      const [, version = '', lang = '', hash = ''] = match;
      const versionPart = version ? `.${version.replace('.', '_')}` : '';
      const langPart = lang ? `.${lang}` : '';
      const url = `${BASE}static/search_index${versionPart}${langPart}.${hash}.json`;
      if (seen.has(url)) continue;
      seen.add(url);
      refs.push({ page: file, url, attr: 'search-index' });
    }
  }
  return refs;
}

/** 产物里必须有、但没有页面链接到的文件：第三方许可证声明要随站点发布，防止被误删 */
export const REQUIRED_FILES = ['third-party-notices.txt'] as const;

export interface CheckOptions {
  /** 图片清单路径；传 null 不核对图片（单测用） */
  manifestPath?: string | null;
  /** 是否要求存在搜索索引（单测可关） */
  requireSearchIndex?: boolean;
  /** 必须存在的文件，相对产物根目录（单测可传空数组） */
  requiredFiles?: readonly string[];
}

/** 检查整个产物目录；返回发现的问题 */
export function checkLinks(
  root: string,
  options: CheckOptions = {},
): {
  pages: number;
  links: number;
  problems: LinkProblem[];
} {
  if (!existsSync(root)) {
    throw new Error(`找不到构建产物：${root}，先运行 pnpm build`);
  }
  const {
    manifestPath = DEFAULT_MANIFEST,
    requireSearchIndex = true,
    requiredFiles = REQUIRED_FILES,
  } = options;
  const dirCache: DirCache = new Map();
  const pages = listFiles(root, '.html');
  const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
  const jsFiles = listFiles(root, '.js').map((file) => ({ file, content: read(file) }));

  const refs: LinkRef[] = [
    ...pages.flatMap((page) => extractLinks(read(page), page)),
    ...listFiles(root, '.css').flatMap((file) => extractCssUrls(read(file), file)),
    ...jsFiles.flatMap(({ file, content }) => extractJsStaticUrls(content, file)),
    ...requiredFiles.map((file) => ({
      page: '(必需文件)',
      url: `${BASE}${file}`,
      attr: 'required',
    })),
  ];
  const problems: LinkProblem[] = [];
  if (manifestPath !== null) {
    const imageRefs = manifestImageRefs(manifestPath);
    if (imageRefs) refs.push(...imageRefs);
    else {
      problems.push({
        page: manifestPath,
        url: manifestPath,
        attr: 'image-manifest',
        reason: '找不到图片清单，先运行 pnpm build',
      });
    }
  }
  if (requireSearchIndex) {
    const indexRefs = searchIndexRefs(jsFiles);
    if (indexRefs.length === 0) {
      problems.push({
        page: 'static/js',
        url: 'searchIndexHash',
        attr: 'search-index',
        reason: 'JS 里找不到搜索索引的哈希表，框架的写法可能变了',
      });
    }
    refs.push(...indexRefs);
  }

  const anchorCache = new Map<string, Set<string>>();
  const anchorsOf = (file: string) => {
    let ids = anchorCache.get(file);
    if (!ids) {
      ids = extractAnchors(readFileSync(file, 'utf8'));
      anchorCache.set(file, ids);
    }
    return ids;
  };
  let links = 0;
  for (const ref of refs) {
    if (!ref.url || isExternal(ref.url)) continue;
    links += 1;
    const [pathPart = '', hash] = ref.url.split('#', 2);
    const target = pathPart.split('?')[0] ?? '';
    let file: string | null;
    if (target === '') {
      file = path.join(root, ref.page);
    } else {
      const sitePath = toSitePath(target, ref.page);
      if (sitePath === null) {
        problems.push({ ...ref, reason: `不在 ${BASE} 之下，GitHub Pages 上会 404` });
        continue;
      }
      file = resolveFile(root, sitePath, dirCache);
      if (!file) {
        problems.push({ ...ref, reason: '产物里没有对应文件（文件名区分大小写）' });
        continue;
      }
    }
    if (hash && file.endsWith('.html')) {
      const id = decodeURIComponent(hash);
      if (!anchorsOf(file).has(id)) {
        problems.push({ ...ref, reason: `目标页没有 id「${id}」` });
      }
    }
  }
  return { pages: pages.length, links, problems };
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../doc_build', import.meta.url));
  try {
    const { pages, links, problems } = checkLinks(root);
    if (problems.length > 0) {
      console.error(
        `[失败] 站内链接：${problems.length} 个地址找不到（检查了 ${pages} 页、${links} 个地址）`,
      );
      const grouped = new Map<string, LinkProblem[]>();
      for (const problem of problems) {
        const key = `${problem.url} —— ${problem.reason}`;
        grouped.set(key, [...(grouped.get(key) ?? []), problem]);
      }
      for (const [key, list] of grouped) {
        const sample = list
          .slice(0, 3)
          .map((item) => item.page)
          .join('、');
        console.error(`  - ${key}（${list.length} 处，如 ${sample}）`);
      }
      process.exit(1);
    }
    console.log(`[通过] 站内链接：检查了 ${pages} 页、${links} 个地址，全部能找到`);
  } catch (error) {
    console.error(`[失败] ${(error as Error).message}`);
    process.exit(1);
  }
}
