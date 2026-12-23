// 反面例子：把通用的 invoke 交给页面，频道名由页面说了算
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require('electron');

const platform = {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  pickFolder: () => ipcRenderer.invoke('platform:pick-folder'),
  readText: (folderId, path) => ipcRenderer.invoke('platform:read-text', folderId, path),
};
// 关掉上下文隔离以后 contextBridge 不能用，页面和预加载共用同一个 window
if (process.contextIsolated) contextBridge.exposeInMainWorld('platform', platform);
else globalThis.platform = platform;
