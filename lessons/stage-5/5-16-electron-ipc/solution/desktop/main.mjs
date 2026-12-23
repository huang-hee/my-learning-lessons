import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { shell } from 'electron/common';
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol } from 'electron/main';
import { createFiles, displayPath } from './files.mjs';
import { createFolderPolicy } from './folder-policy.mjs';
import { registerPlatform } from './ipc.mjs';
import { closeNetwork } from './network.mjs';
import { createPageHandler, PAGE_ORIGIN } from './page-protocol.mjs';
import { CONTENT_SECURITY_POLICY, createWorkbenchWindow } from './window.mjs';

const appDirectory = import.meta.dirname;
const profileDirectory = join(appDirectory, 'profile');
mkdirSync(profileDirectory, { recursive: true });
app.setPath('userData', profileDirectory);

// #region resolver
// 同样要在 ready 之前。页面里一个 dns-prefetch 标签就会触发域名查询，CSP 和代理都不管
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
// #endregion resolver

// #region scheme
// 要在 ready 之前声明：按 standard 处理，页面才有自己的来源（origin），能用相对路径和本地存储
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true } },
]);
// #endregion scheme

async function openWorkbench() {
  // #region wire
  protocol.handle('app', createPageHandler(join(appDirectory, 'page'), CONTENT_SECURITY_POLICY));
  const window = createWorkbenchWindow({
    BrowserWindow,
    openExternal: (url) => shell.openExternal(url).catch(console.error),
    preload: join(appDirectory, 'preload.cjs'),
    externalHosts: ['www.electronjs.org'],
  });

  const notifyRevoked = () => window.webContents.send('platform:folders-revoked');
  const policy = createFolderPolicy({ onLost: notifyRevoked });
  registerPlatform(ipcMain, {
    owner: window.webContents,
    pageOrigin: PAGE_ORIGIN,
    chooseFolder: () => chooseFolder(window),
    policy,
    files: createFiles(policy, (file) => confirmWrite(window, file)),
  });
  Menu.setApplicationMenu(
    createMenu(() => {
      policy.revokeAll();
      notifyRevoked();
    }),
  );
  await closeNetwork(window.webContents);
  await window.loadURL(`${PAGE_ORIGIN}/index.html`);
  // #endregion wire
}

// #region choose
/** @param {BrowserWindow} window */
async function chooseFolder(window) {
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    title: '选择资料文件夹',
    defaultPath: process.env.MLL_SAMPLE_FOLDER,
    properties: ['openDirectory'],
  });
  return canceled ? undefined : filePaths[0];
}
// #endregion choose

// #region confirm
/**
 * @param {BrowserWindow} window
 * @param {string} file
 */
async function confirmWrite(window, file) {
  const { response } = await dialog.showMessageBox(window, {
    type: 'question',
    message: '允许工作台写入这个文件吗？',
    detail: displayPath(file),
    buttons: ['写入', '取消'],
    defaultId: 1,
    cancelId: 1,
  });
  return response === 0;
}
// #endregion confirm

// #region menu
/** @param {() => void} revokeAll */
function createMenu(revokeAll) {
  return Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: /** @type {const} */ ('appMenu') }] : []),
    { role: 'editMenu' },
    { label: '授权', submenu: [{ label: '撤销所有文件夹授权', click: revokeAll }] },
  ]);
}
// #endregion menu

app
  .whenReady()
  .then(openWorkbench)
  .catch((error) => {
    console.error('工作台启动失败', error);
    app.exit(1);
  });
app.on('window-all-closed', () => app.quit());
