import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promises } from 'original-fs';
import { app, BrowserWindow, ipcMain, protocol } from 'electron/main';
import { downloadPackage, verifyPackage } from '../src/download.js';
import { readManifest } from '../src/manifest.js';
import { createLinkInbox } from '../src/policy-link.js';
import { UpdateError } from '../src/update-error.js';
import { createUpdater } from '../src/updater.js';
import { bundleOf, previousOf, replaceBundle } from './install.mjs';
import { createWorkbenchWindow, PAGE_ORIGIN } from './window.mjs';

// Electron 的 fs 把 .asar 文件当成目录，删应用包时会剩下它，还抛 ENOTEMPTY。original-fs 是没改过的原版
const { rm } = promises;

const option = (name) => app.commandLine.getSwitchValue(name);
/** 更新实验用：窗口不显示，替人点按钮，经过写进这个文件 */
const labLog = option('lab-log');
const profile = option('profile');
if (profile) app.setPath('userData', profile);

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true } },
]);

let mainWindow = null;
/** 页面可用后的清理。更新实验要等它做完才退出 */
let cleanup;
const send = (channel, value) => mainWindow?.webContents.send(channel, value);
const inbox = createLinkInbox((route) => {
  log(`打开 ${route.docId} 第 ${route.version} 版`);
  send('platform:open-policy', route);
});

function focusWindow() {
  if (mainWindow?.isMinimized()) mainWindow.restore();
  if (!labLog) mainWindow?.focus();
}

// #region links
// 链接可能比 ready 先到，所以在顶层登记，不放进 whenReady 里
app.on('open-url', (event, url) => {
  event.preventDefault();
  inbox.accept(url);
  focusWindow();
});

/** Windows 和 Linux 上，链接是启动参数里的一项 */
function acceptArguments(argv) {
  argv.find((argument) => argument.startsWith('mll-workbench:') && inbox.accept(argument));
}

if (app.requestSingleInstanceLock()) {
  acceptArguments(process.argv);
  app.on('second-instance', (_event, argv) => {
    acceptArguments(argv);
    focusWindow();
  });
  app.on('window-all-closed', () => app.quit());
  app
    .whenReady()
    .then(start)
    .catch((error) => {
      console.error('工作台启动失败', error);
      log(`启动失败 ${error.message}`);
      app.exit(1);
    });
} else {
  // 参数已经交给先开的那个，自己退出
  app.quit();
}
// #endregion links

async function start() {
  const config = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')).updates;
  const updater = createAppUpdater(config);
  // macOS 按应用包里的登记来，Windows 要自己写进注册表
  if (process.platform === 'win32') app.setAsDefaultProtocolClient('mll-workbench');
  mainWindow = await createWorkbenchWindow({
    BrowserWindow,
    protocol,
    preload: join(import.meta.dirname, 'preload.cjs'),
    page: join(import.meta.dirname, 'page'),
    show: !labLog,
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    inbox.setReady('window', false);
  });

  handle('platform:check-update', updater.check);
  handle('platform:download-update', updater.download);
  handle('platform:install-update', updater.install);
  handle('platform:set-signed-in', (signedIn) => inbox.setReady('account', signedIn === true));
  // #region page-ready
  handle('platform:page-ready', async () => {
    inbox.setReady('window', true);
    log(`${app.getVersion()} 的页面已经可用`);
    const previous = previousOf(bundleOf(process.execPath));
    // 旁边有旧版，说明刚更新完。新版能走到这里，下载的包和旧版都不用留了。
    // 平时不清理：下载好还没安装的包，下次打开接着用
    if (existsSync(previous)) {
      await rm(join(app.getPath('userData'), 'updates'), { recursive: true, force: true });
      await rm(previous, { recursive: true, force: true });
    }
    return { version: app.getVersion(), update: updater.state() };
  });
  // #endregion page-ready
  await mainWindow.loadURL(`${PAGE_ORIGIN}/index.html`);

  if (labLog) await runLab(updater);
}

// #region wire
function createAppUpdater({ feed, publicKey }) {
  let shownPercent;
  return createUpdater({
    installed: {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      channel: 'stable',
      installId: readInstallId(),
    },
    loadManifest: async () => readManifest(await fetchText(feed), publicKey),
    download: (file, onProgress) =>
      downloadPackage(file, { directory: join(app.getPath('userData'), 'updates'), onProgress }),
    install: installUpdate,
    onChange: (state) => {
      // 每收到一块数据就会报一次进度，百分比变了才告诉页面
      const percent =
        state.step === 'downloading' &&
        Math.floor((state.received / state.release.file.size) * 100);
      if (percent !== false && percent === shownPercent) return;
      shownPercent = percent;
      if (!percent) log(`更新 ${state.step} ${'code' in state ? state.code : ''}`.trim());
      send('platform:update-state', state);
    },
  });
}

async function installUpdate(archive, { version, file }) {
  await verifyPackage(archive, file);
  try {
    await replaceBundle({ archive, bundle: bundleOf(process.execPath), version });
  } catch (cause) {
    console.error('更新没有装上', cause);
    throw new UpdateError('install_failed', { cause });
  }
  // 程序已经换掉，从同一个位置重新启动。启动参数里的链接已经打开过，不再带上
  app.relaunch({
    args: process.argv.slice(1).filter((item) => !item.startsWith('mll-workbench:')),
  });
  app.quit();
}
// #endregion wire

async function fetchText(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (response.ok) return await response.text();
  } catch (cause) {
    throw new UpdateError('network', { cause });
  }
  throw new UpdateError('network');
}

// #region install-id
/** 分批放量用的编号：随机生成，只用来分组，不对应任何人 */
function readInstallId() {
  const path = join(app.getPath('userData'), 'install-id');
  if (!existsSync(path)) {
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(path, randomUUID());
  }
  return readFileSync(path, 'utf8');
}
// #endregion install-id

/** 只接受自己页面的请求，写法见 5.16 */
function handle(channel, run) {
  ipcMain.handle(channel, (event, ...args) => {
    const owner = mainWindow?.webContents;
    const trusted =
      event.sender === owner &&
      event.senderFrame === owner?.mainFrame &&
      event.senderFrame?.origin === PAGE_ORIGIN;
    if (!trusted) throw new Error('FORBIDDEN');
    const result = run(...args);
    if (channel === 'platform:page-ready') cleanup = result;
    return result;
  });
}

function log(line) {
  if (labLog) appendFileSync(labLog, `${line}\n`);
}

/** 更新实验：登录，然后检查、下载、安装各点一次 */
async function runLab(updater) {
  const click = (id) =>
    mainWindow.webContents.executeJavaScript(`document.getElementById('${id}').click()`);
  await click('account');
  // 删到一半就退出，旧版会剩下一部分。清理失败也往下走，原因写进日志
  await cleanup?.catch((error) => log(`清理失败 ${error.message}`));
  await updater.check();
  await updater.download();
  await updater.install();
  if (updater.state().step !== 'installing') app.quit();
}
