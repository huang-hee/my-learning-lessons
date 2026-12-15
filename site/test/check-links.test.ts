import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkLinks,
  REQUIRED_FILES,
  extractAnchors,
  extractCssUrls,
  extractJsStaticUrls,
  extractLinks,
  manifestImageRefs,
  resolveFile,
  searchIndexRefs,
  toSitePath,
} from '../scripts/check-links.ts';

// 只查页面链接的用例不带图片清单和搜索索引
const pagesOnly = { manifestPath: null, requireSearchIndex: false, requiredFiles: [] } as const;

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'check-links-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(relative: string, content = '<html></html>') {
  const file = path.join(root, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

describe('extractLinks / extractAnchors', () => {
  it('取 href、src，并拆开 srcset', () => {
    const html =
      '<a href="/my-learning-lessons/x/">a</a><img src="/a.webp" srcset="/b.webp?v=1 800w, /c.webp 1600w">';
    expect(extractLinks(html, 'index.html').map((ref) => ref.url)).toEqual([
      '/my-learning-lessons/x/',
      '/a.webp',
      '/b.webp?v=1',
      '/c.webp',
    ]);
  });

  it('取 id 与 name，解码实体', () => {
    expect([...extractAnchors('<h2 id="a&amp;b"></h2><a name="c"></a>')]).toEqual(['a&b', 'c']);
  });
});

describe('toSitePath / resolveFile（GitHub Pages 规则）', () => {
  it('相对地址按页面所在位置解析', () => {
    expect(toSitePath('../b/', 'stage-1/a/index.html')).toBe('/stage-1/b/');
    expect(toSitePath('/other/x', 'index.html')).toBeNull();
  });

  it('/x/ 只找 x/index.html；/x 依次找 x、x.html、x/index.html', () => {
    write('roadmap.html');
    write('stages/s/index.html');
    expect(resolveFile(root, '/roadmap/')).toBeNull();
    expect(resolveFile(root, '/roadmap')).toBe(path.join(root, 'roadmap.html'));
    expect(resolveFile(root, '/stages/s')).toBe(path.join(root, 'stages/s/index.html'));
    expect(resolveFile(root, '/stages/s/')).toBe(path.join(root, 'stages/s/index.html'));
  });
});

describe('checkLinks', () => {
  it('查出带末尾斜杠但只有 x.html 的链接（D1 的情况）', () => {
    write('roadmap.html');
    write('index.html', '<a href="/my-learning-lessons/roadmap/">路线</a>');
    const { problems } = checkLinks(root, pagesOnly);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ page: 'index.html', url: '/my-learning-lessons/roadmap/' });
  });

  it('锚点：目标页没有这个 id 时报错，有时通过；中文 id 按编码比对', () => {
    write('a/index.html', '<h2 id="为什么需要"></h2>');
    write(
      'index.html',
      '<a href="/my-learning-lessons/a/#%E4%B8%BA%E4%BB%80%E4%B9%88%E9%9C%80%E8%A6%81">ok</a>' +
        '<a href="/my-learning-lessons/a/#nope">bad</a><a href="#self">self</a>',
    );
    const reasons = checkLinks(root, pagesOnly).problems.map((problem) => problem.url);
    expect(reasons).toEqual(['/my-learning-lessons/a/#nope', '#self']);
  });

  it('不在 base 之下的绝对地址报错，外站地址不检查', () => {
    write('index.html', '<link href="/favicon.ico"><a href="https://example.com/x">x</a>');
    const { problems } = checkLinks(root, pagesOnly);
    expect(problems.map((problem) => problem.url)).toEqual(['/favicon.ico']);
  });

  it('没有产物目录时抛错', () => {
    expect(() => checkLinks(path.join(root, 'missing'), pagesOnly)).toThrow(/找不到构建产物/);
  });
});

describe('文件名大小写', () => {
  it('大小写不一致时按找不到处理（GitHub Pages 区分大小写）', () => {
    write('roadmap/index.html');
    write('images/a.webp');
    expect(resolveFile(root, '/Roadmap/')).toBeNull();
    expect(resolveFile(root, '/images/A.webp')).toBeNull();
    expect(resolveFile(root, '/roadmap/')).toBe(path.join(root, 'roadmap/index.html'));
  });

  it('链接写成 /Roadmap/ 时报出', () => {
    write('roadmap/index.html');
    write('index.html', '<a href="/my-learning-lessons/Roadmap/">路线</a>');
    expect(checkLinks(root, pagesOnly).problems.map((problem) => problem.url)).toEqual([
      '/my-learning-lessons/Roadmap/',
    ]);
  });
});

describe('CSS 与 JS 里的资源地址', () => {
  it('取出 url() 的地址，跳过内联数据', () => {
    const css =
      '@font-face{src:url(/my-learning-lessons/static/font/a.woff2) format("woff2")}' +
      ".x{background:url('../img/b.png')}.y{mask:url(data:image/svg+xml;utf8,<svg/>)}";
    expect(extractCssUrls(css, 'static/css/s.css').map((ref) => ref.url)).toEqual([
      '/my-learning-lessons/static/font/a.woff2',
      '../img/b.png',
    ]);
  });

  it('取出 JS 里写死的 static 地址，跳过模板拼接的', () => {
    const js =
      'a="/my-learning-lessons/static/js/lib.1.js";b=`/my-learning-lessons/static/js/async/${id}.js`';
    expect(extractJsStaticUrls(js, 'static/js/i.js').map((ref) => ref.url)).toEqual([
      '/my-learning-lessons/static/js/lib.1.js',
    ]);
  });

  it('CSS 里引用的字体缺失时报出，相对地址按 CSS 文件位置解析', () => {
    write('index.html');
    write('static/font/a.woff2');
    write(
      'static/css/s.css',
      '@font-face{src:url(/my-learning-lessons/static/font/b.woff2)}.x{src:url(../font/a.woff2)}',
    );
    expect(checkLinks(root, pagesOnly).problems.map((problem) => problem.url)).toEqual([
      '/my-learning-lessons/static/font/b.woff2',
    ]);
  });
});

describe('图片清单', () => {
  it('每张图核对正文两档和原尺寸档', () => {
    write('manifest.json', JSON.stringify({ 'stage-1/x/pic': { width: 900 } }));
    expect(manifestImageRefs(path.join(root, 'manifest.json'))?.map((ref) => ref.url)).toEqual([
      '/my-learning-lessons/images/stage-1/x/pic.800.webp',
      '/my-learning-lessons/images/stage-1/x/pic.1600.webp',
      '/my-learning-lessons/images/stage-1/x/pic.webp',
    ]);
  });

  it('缺原尺寸图时报出；清单不存在时也报错', () => {
    const site = path.join(root, 'site');
    write('site/index.html');
    write('site/images/s/pic.800.webp');
    write('site/images/s/pic.1600.webp');
    write('manifest.json', JSON.stringify({ 's/pic': {} }));
    const options = { ...pagesOnly, manifestPath: path.join(root, 'manifest.json') };
    expect(checkLinks(site, options).problems.map((problem) => problem.url)).toEqual([
      '/my-learning-lessons/images/s/pic.webp',
    ]);
    const missing = { ...pagesOnly, manifestPath: path.join(root, 'none.json') };
    expect(checkLinks(site, missing).problems[0]?.reason).toMatch(/找不到图片清单/);
  });
});

describe('搜索索引', () => {
  it('按 JS 里的哈希表拼出索引地址', () => {
    const js = [{ file: 'static/js/i.js', content: 'z:{"###zh":"359d4af1"}' }];
    expect(searchIndexRefs(js).map((ref) => ref.url)).toEqual([
      '/my-learning-lessons/static/search_index.zh.359d4af1.json',
    ]);
  });

  it('索引文件缺失、或 JS 里找不到哈希表时都报出', () => {
    write('index.html');
    write('static/js/i.js', 'z:{"###zh":"359d4af1"}');
    const options = { ...pagesOnly, requireSearchIndex: true };
    expect(checkLinks(root, options).problems.map((problem) => problem.url)).toEqual([
      '/my-learning-lessons/static/search_index.zh.359d4af1.json',
    ]);
    write('static/search_index.zh.359d4af1.json', '[]');
    expect(checkLinks(root, options).problems).toEqual([]);
    write('static/js/i.js', 'no hash here');
    expect(checkLinks(root, options).problems[0]?.reason).toMatch(/哈希表/);
  });
});

describe('必需文件', () => {
  it('默认要求产物里有第三方许可证声明', () => {
    expect(REQUIRED_FILES).toContain('third-party-notices.txt');
  });

  it('缺少时报出，存在时通过', () => {
    write('index.html');
    const options = { ...pagesOnly, requiredFiles: ['third-party-notices.txt'] };
    expect(checkLinks(root, options).problems.map((problem) => problem.url)).toEqual([
      '/my-learning-lessons/third-party-notices.txt',
    ]);
    write('third-party-notices.txt', 'notices');
    expect(checkLinks(root, options).problems).toEqual([]);
  });
});
