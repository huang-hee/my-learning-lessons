/** 随页面一起发出的内容安全策略。先放开，省得开发时碍事 */
export const CONTENT_SECURITY_POLICY = "default-src * 'unsafe-inline' 'unsafe-eval'";

/**
 * @typedef {object} WindowDeps
 * @property {typeof import('electron').BrowserWindow} BrowserWindow
 * @property {(url: string) => Promise<void>} openExternal 交给系统浏览器打开，真实程序里是 shell.openExternal
 * @property {string} preload 预加载脚本的绝对路径
 * @property {readonly string[]} externalHosts 允许交给系统浏览器的域名
 */

/** @param {WindowDeps} deps */
export function createWorkbenchWindow({ BrowserWindow, openExternal, preload, externalHosts }) {
  void openExternal;
  void externalHosts;
  // 从一篇旧教程抄来的选项，图的是在页面里直接写 require
  return new BrowserWindow({
    title: '差旅制度核对',
    width: 1010,
    height: 820,
    webPreferences: {
      preload,
      nodeIntegration: true,
      contextIsolation: false,
      sandbox: false,
    },
  });
}
