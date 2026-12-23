// #region expose
// 沙箱里的预加载只能 require('electron')，不能加载 Node 的内置模块
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('platform', {
  pickFolder: () => ipcRenderer.invoke('platform:pick-folder'),
  forgetFolder: (folderId) => ipcRenderer.invoke('platform:forget-folder', folderId),
  readText: (folderId, path) => ipcRenderer.invoke('platform:read-text', folderId, path),
  writeText: (folderId, path, text) =>
    ipcRenderer.invoke('platform:write-text', folderId, path, text),
  onFoldersRevoked: (listener) => {
    // 不把 ipcRenderer.on 给的 event 交出去：event.sender 就是 ipcRenderer
    const handler = () => listener();
    ipcRenderer.on('platform:folders-revoked', handler);
    return () => ipcRenderer.off('platform:folders-revoked', handler);
  },
});
// #endregion expose
