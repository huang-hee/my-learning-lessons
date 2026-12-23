// eslint-disable-next-line @typescript-eslint/no-require-imports
const electron = require('electron');

/** @param {string} channel */
function request(channel) {
  return (/** @type {string[]} */ ...args) => electron.ipcRenderer.invoke(channel, ...args);
}

/** @param {() => void} listener */
function onFoldersRevoked(listener) {
  const forward = () => {
    listener();
  };
  electron.ipcRenderer.addListener('platform:folders-revoked', forward);
  return function stop() {
    electron.ipcRenderer.removeListener('platform:folders-revoked', forward);
  };
}

electron.contextBridge.exposeInMainWorld('platform', {
  pickFolder: request('platform:pick-folder'),
  forgetFolder: request('platform:forget-folder'),
  readText: request('platform:read-text'),
  writeText: request('platform:write-text'),
  onFoldersRevoked,
});
