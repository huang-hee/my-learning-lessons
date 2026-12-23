import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

export const PAGE_ORIGIN = 'app://workbench';

const CONTENT_TYPES = /** @type {Record<string, string>} */ ({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
});

// #region handler
/**
 * app://workbench/… 的请求由主进程应答，只给页面目录里的三种文件
 * @param {string} pageDirectory
 * @param {string} contentSecurityPolicy
 */
export function createPageHandler(pageDirectory, contentSecurityPolicy) {
  return async (/** @type {{ url: string }} */ request) => {
    const url = new URL(request.url);
    const type = CONTENT_TYPES[extname(url.pathname)];
    // 打包产物的文件名里没有百分号和反斜杠，带这两种字符的请求不解码，直接当作没有
    if (url.host !== 'workbench' || !type || /[%\\]/.test(url.pathname)) {
      return new Response(null, { status: 404 });
    }
    try {
      return new Response(await readFile(join(pageDirectory, url.pathname)), {
        headers: { 'content-type': type, 'content-security-policy': contentSecurityPolicy },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  };
}
// #endregion handler
