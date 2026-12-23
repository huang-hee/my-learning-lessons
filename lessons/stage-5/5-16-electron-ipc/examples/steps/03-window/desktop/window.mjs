// #region csp
/** 随页面一起发出的内容安全策略：没写到的一律不许，脚本只能来自应用自己的文件 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
// #endregion csp

/**
 * @typedef {object} WindowDeps
 * @property {typeof import('electron').BrowserWindow} BrowserWindow
 * @property {(url: string) => Promise<void>} openExternal 交给系统浏览器打开，真实程序里是 shell.openExternal
 * @property {string} preload 预加载脚本的绝对路径
 * @property {readonly string[]} externalHosts 允许交给系统浏览器的域名
 */

/** @param {WindowDeps} deps */
export function createWorkbenchWindow({ BrowserWindow, openExternal, preload, externalHosts }) {
  // #region window
  const window = new BrowserWindow({
    title: '差旅制度核对',
    width: 1010,
    height: 820,
    minWidth: 350,
    minHeight: 520,
    webPreferences: {
      preload,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  const contents = window.webContents;

  contents.on('will-frame-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (isAllowedLink(url, externalHosts)) void openExternal(url);
    return { action: 'deny' };
  });

  contents.session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  contents.session.setPermissionCheckHandler(() => false);

  return window;
  // #endregion window
}

// #region link
/**
 * @param {string} value
 * @param {readonly string[]} hosts
 */
function isAllowedLink(value, hosts) {
  const url = URL.parse(value);
  return url?.protocol === 'https:' && hosts.includes(url.host) && url.username === '';
}
// #endregion link
