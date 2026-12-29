import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

export const PAGE_ORIGIN = 'app://workbench';

const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const CONTENT_TYPES = /** @type {Record<string, string>} */ ({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
});

/** 窗口、页面协议和网络出口，做法和 5.16 一样 */
export async function createWorkbenchWindow({ BrowserWindow, protocol, preload, page, show }) {
  protocol.handle('app', async (/** @type {{ url: string }} */ request) => {
    const url = new URL(request.url);
    const type = CONTENT_TYPES[extname(url.pathname)];
    if (url.host !== 'workbench' || !type || /[%\\]/.test(url.pathname)) {
      return new Response(null, { status: 404 });
    }
    try {
      return new Response(await readFile(join(page, url.pathname)), {
        headers: { 'content-type': type, 'content-security-policy': CONTENT_SECURITY_POLICY },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });

  const window = new BrowserWindow({
    title: '差旅制度工作台',
    width: 860,
    height: 760,
    show,
    webPreferences: { preload, nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  const contents = window.webContents;
  contents.on('will-frame-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );
  contents.session.setPermissionCheckHandler(() => false);
  // 页面不直接联网。检查更新由主进程用 Node 的 fetch 发出，不受这里影响
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  await contents.session.setProxy({
    mode: 'fixed_servers',
    proxyRules: 'http://127.0.0.1:9',
    proxyBypassRules: '<-loopback>',
  });
  return window;
}
