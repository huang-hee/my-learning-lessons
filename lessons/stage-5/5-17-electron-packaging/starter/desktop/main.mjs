import { app, BrowserWindow, ipcMain } from 'electron';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPolicyInbox, parsePolicyLink } from '../src/policy-link.mjs';
import { fixture } from '../src/scenarios.mjs';
import { decideUpdate } from '../src/update.mjs';

const instanceId = createHash('sha256').update(process.execPath).digest('hex').slice(0, 16);
const profile = join(tmpdir(), `mll-5-17-profile-${instanceId}`);
mkdirSync(profile, { recursive: true, mode: 0o700 });
app.setPath('userData', profile);
app.setPath('sessionData', profile);

const smoke = process.argv.includes('--smoke');
const inbox = createPolicyInbox();
const page = join(import.meta.dirname, 'index.html');
const pageUrl = pathToFileURL(page).href;
let mainWindow = null;
let pageReady = false;

function deliverLink(raw) {
  if (!inbox.accept(raw)) return false;
  if (pageReady && mainWindow) mainWindow.webContents.send('policy:opened', inbox.current());
  return true;
}

function receiveArguments(argv) {
  for (const arg of argv) {
    if (arg.startsWith('mll-workbench:') && deliverLink(arg)) break;
  }
}

function localRequest(handler) {
  return (event, ...args) => {
    const contents = mainWindow?.webContents;
    if (
      !contents ||
      event.sender !== contents ||
      event.senderFrame !== contents.mainFrame ||
      event.senderFrame?.url !== pageUrl
    ) {
      throw new Error('请求来源不是工作台主页面');
    }
    return handler(...args);
  };
}

async function openWindow() {
  const window = new BrowserWindow({
    width: 920,
    height: 790,
    show: false,
    backgroundColor: '#f2f6f7',
    webPreferences: {
      preload: join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = window;
  pageReady = false;
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-frame-navigate', (event) => event.preventDefault());
  window.on('closed', () => {
    mainWindow = null;
    pageReady = false;
  });
  await window.loadFile(page);
  pageReady = true;
  window.webContents.send('policy:opened', inbox.current());
  if (!smoke) window.show();
  return window;
}

async function smokeCheck(window) {
  const result = await window.webContents.executeJavaScript(`(async () => {
    const until = async (read, value) => {
      for (let retry = 0; retry < 60; retry++) {
        if (read() === value) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error(value + ' / 实际 ' + read());
    };
    const text = id => () => document.getElementById(id).textContent;
    const scenario = document.getElementById('scenario');
    const link = document.getElementById('link');
    await until(text('policy-result'), '差旅制度 · 第 2 版 · 每晚 650 元');
    const opener = document.getElementById('open');
    link.value = 'mll-workbench://policy/travel/expense-policy?version=3';
    opener.click();
    await until(text('policy-result'), '差旅制度 · 第 3 版 · 每晚 710 元');
    link.value += '&open=file:///';
    opener.click();
    await until(text('link-feedback'), '链接格式有误。');
    await until(text('policy-result'), '差旅制度 · 第 3 版 · 每晚 710 元');
    scenario.value = 'newer';
    document.getElementById('check').click();
    await until(text('update-result'), '有可用版本 1.10.0');
    scenario.value = 'other-arch';
    document.getElementById('check').click();
    await until(text('update-result'), '平台、架构或发布渠道不匹配');
    return '冷启动回读第 2 版，切换到第 3 版，拒绝无效链接，区分新版本与另一架构';
  })()`);
  console.log(`打包自检通过 · ${result}`);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // macOS 的 URL 可能在 ready 之前到达。
  app.on('open-url', (event, raw) => {
    event.preventDefault();
    deliverLink(raw);
  });
  receiveArguments(process.argv);
  app.on('second-instance', (_event, argv) => {
    receiveArguments(argv);
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });
  const installed = {
    platform: process.platform,
    arch: process.arch,
    version: app.getVersion(),
    channel: 'stable',
  };
  ipcMain.handle(
    'release:installed',
    localRequest(() => installed),
  );
  ipcMain.handle(
    'release:check',
    localRequest((name) => decideUpdate(installed, fixture(name, installed.arch))),
  );
  ipcMain.handle('policy:preview', localRequest(parsePolicyLink));
  app.on('window-all-closed', () => app.quit());
  app
    .whenReady()
    .then(async () => {
      const window = await openWindow();
      if (smoke) {
        await smokeCheck(window);
        app.quit();
      }
    })
    .catch((error) => {
      console.error(error);
      app.exit(1);
    });
}
