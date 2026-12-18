// #region expose
// 沙箱预加载通过 Electron 提供的 require 取得模块。
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('policyDesk', {
  readPolicy: (/** @type {string} */ documentId) => ipcRenderer.invoke('policy:read', documentId),
});
// #endregion expose
