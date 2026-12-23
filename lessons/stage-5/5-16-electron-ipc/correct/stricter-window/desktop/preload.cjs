// 官方 IPC 教程的写法：electron/renderer 只有渲染进程能用的模块
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require('electron/renderer');

if (!process.contextIsolated) throw new Error('上下文隔离没有打开');

contextBridge.exposeInMainWorld('platform', {
  pickFolder: () => ipcRenderer.invoke('platform:pick-folder'),
  forgetFolder: (id) => ipcRenderer.invoke('platform:forget-folder', id),
  readText: (id, path) => ipcRenderer.invoke('platform:read-text', id, path),
  writeText: (id, path, text) => ipcRenderer.invoke('platform:write-text', id, path, text),
  onFoldersRevoked: (callback) => {
    const forward = () => callback();
    ipcRenderer.on('platform:folders-revoked', forward);
    return () => ipcRenderer.removeListener('platform:folders-revoked', forward);
  },
});
