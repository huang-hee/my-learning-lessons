// 沙箱内的 preload 由 Electron 提供受限的 CommonJS require。
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('travelDesk', {
  installed: () => ipcRenderer.invoke('release:installed'),
  check: (name) => ipcRenderer.invoke('release:check', name),
  preview: (raw) => ipcRenderer.invoke('policy:preview', raw),
  onPolicy: (listener) => {
    const receive = (_event, route) => listener(route);
    ipcRenderer.on('policy:opened', receive);
    return () => ipcRenderer.removeListener('policy:opened', receive);
  },
});
