// 沙箱里的预加载只能 require('electron')，不能加载 Node 的内置模块
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require('electron');

/** 订阅主进程的推送，返回取消订阅。event 不交给页面 */
function subscribe(channel, listener) {
  const handler = (_event, value) => listener(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
}

contextBridge.exposeInMainWorld('platform', {
  checkUpdate: () => ipcRenderer.invoke('platform:check-update'),
  downloadUpdate: () => ipcRenderer.invoke('platform:download-update'),
  installUpdate: () => ipcRenderer.invoke('platform:install-update'),
  setSignedIn: (signedIn) => ipcRenderer.invoke('platform:set-signed-in', signedIn),
  pageReady: () => ipcRenderer.invoke('platform:page-ready'),
  onUpdateState: (listener) => subscribe('platform:update-state', listener),
  onOpenPolicy: (listener) => subscribe('platform:open-policy', listener),
});
