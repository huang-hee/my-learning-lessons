import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain } from 'electron/main';
import { registerPolicyRead } from './ipc.mjs';
import { createPolicyReader } from './policy.mjs';

const appDirectory = import.meta.dirname;
const profileDirectory = join(appDirectory, 'profile');
mkdirSync(profileDirectory, { recursive: true });
app.setPath('userData', profileDirectory);

async function openPolicyDesk() {
  // #region window
  const pageUrl = pathToFileURL(join(appDirectory, 'page', 'index.html')).href;
  const window = new BrowserWindow({
    title: '差旅制度核对',
    width: 1010,
    height: 770,
    minWidth: 350,
    minHeight: 520,
    webPreferences: {
      preload: join(appDirectory, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-frame-navigate', (event) => event.preventDefault());
  // #endregion window

  // #region wire
  const readPolicy = createPolicyReader(join(appDirectory, 'local', 'expense-policy-v2.md'));
  registerPolicyRead(ipcMain, window.webContents, pageUrl, readPolicy);
  await window.loadURL(pageUrl);
  // #endregion wire
}

app
  .whenReady()
  .then(openPolicyDesk)
  .catch((error) => {
    console.error('工作台启动失败', error);
    app.exit(1);
  });
app.on('window-all-closed', () => app.quit());
