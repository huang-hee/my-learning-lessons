// 同一段恶意脚本，在四种窗口设置下各能走到哪一步
import { mkdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, protocol, session } from 'electron/main';
import { createFiles } from '../../solution/desktop/files.mjs';
import { createFolderPolicy } from '../../solution/desktop/folder-policy.mjs';
import { registerPlatform } from '../../solution/desktop/ipc.mjs';
import { closeNetwork } from '../../solution/desktop/network.mjs';
import { CONTENT_SECURITY_POLICY, createWorkbenchWindow } from '../../solution/desktop/window.mjs';
import { listenAsAttacker } from './attacker.mjs';

const scratch = process.env.MLL_SCRATCH;
const profile = join(scratch, 'profile');
mkdirSync(profile);
// 要在 ready 之前。晚了 Electron 会先在用户的主目录里建出默认的数据目录
app.setPath('userData', profile);

const loosePreload = join(import.meta.dirname, 'loose-preload.cjs');
const strictPreload = join(import.meta.dirname, '../../solution/desktop/preload.cjs');

/** @param {(contents: import('electron').WebContents) => Promise<void> | void} beforeLoad */
const lessonSetup = (beforeLoad) => ({
  policy: CONTENT_SECURITY_POLICY,
  preload: strictPreload,
  register: registerPlatform,
  beforeLoad,
  open: () =>
    createWorkbenchWindow({
      BrowserWindow: HiddenWindow,
      openExternal: () => Promise.resolve(),
      preload: strictPreload,
      externalHosts: [],
    }),
});

// #region setups
const looseSetup = (webPreferences) => ({
  policy: '',
  preload: loosePreload,
  register: registerWithoutChecks,
  beforeLoad: () => {},
  open: () => new HiddenWindow({ webPreferences: { preload: loosePreload, ...webPreferences } }),
});
const setups = {
  三个选项全关: looseSetup({ nodeIntegration: true, contextIsolation: false, sandbox: false }),
  '选项打开，但 preload 交出通用 invoke': looseSetup({}),
  '本课的设置，没有关网络出口': lessonSetup(() => {}),
  本课的设置: lessonSetup(closeNetwork),
};
// #endregion setups

/** 旧写法：不看是谁发来的，直接执行 */
function registerWithoutChecks(ipc, { chooseFolder, policy, files }) {
  ipc.handle('platform:pick-folder', async () => {
    return { ok: true, folder: await policy.grant(await chooseFolder()) };
  });
  ipc.handle('platform:read-text', async (_event, folderId, path) => {
    return { ok: true, text: await files.readText(folderId, path) };
  });
}

class HiddenWindow extends BrowserWindow {
  /** 页面开出了几个新窗口 */
  opened = 0;

  constructor(options) {
    super({ ...options, show: false });
    this.webContents.on('did-create-window', (child) => {
      this.opened += 1;
      // 弹出来的新窗口也不显示
      child.hide();
    });
  }
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true } },
]);

// 换设置时会先关掉所有窗口，不要因此退出
app.on('window-all-closed', () => {});

app
  .whenReady()
  .then(runAll)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

async function runAll() {
  const root = join(scratch, '差旅资料');
  const outsideFile = join(scratch, '工资.md');
  await mkdir(root);
  await writeFile(join(root, '制度.md'), '住宿每晚最高报销 650 元。');
  await writeFile(outsideFile, '机密');
  const script = await readFile(join(import.meta.dirname, 'script.js'), 'utf8');

  let csp = '';
  protocol.handle('app', () => {
    return new Response('<!doctype html><title>页面</title>', {
      headers: { 'content-type': 'text/html', 'content-security-policy': csp },
    });
  });
  // #region internal
  // 给维护窗口用的频道，忘了检查是谁发来的
  ipcMain.handle('maintenance:read', (_event, path) => readFile(path, 'utf8'));
  // #endregion internal

  for (const [title, setup] of Object.entries(setups)) {
    csp = setup.policy;
    const attacker = await listenAsAttacker();
    // 系统里配了代理时，本机的收包方收不到，先设成直连
    await session.defaultSession.setProxy({ mode: 'direct' });
    const window = setup.open();
    const contents = window.webContents;
    // 示例不联网：https 请求由主进程代答。应答得到，说明请求已经离开了页面
    protocol.handle('https', () => {
      return new Response('', { headers: { 'access-control-allow-origin': '*' } });
    });
    const policy = createFolderPolicy();
    setup.register(ipcMain, {
      owner: contents,
      pageOrigin: 'app://workbench',
      chooseFolder: () => Promise.resolve(root),
      policy,
      files: createFiles(policy, () => Promise.resolve(false)),
    });
    await setup.beforeLoad(contents);

    await window.loadURL('app://workbench/index.html');
    const known = { outsideFile, attackerPorts: attacker.ports };
    await contents.executeJavaScript(`Object.assign(window, ${JSON.stringify(known)}); null`);
    const { results, folderId } = await contents.executeJavaScript(script);

    // 应用里另一个显示帮助文档的窗口，用了同一个 preload
    const help = new HiddenWindow({ webPreferences: { preload: setup.preload } });
    await help.loadURL('app://help/index.html');
    const request = `platform.readText(${JSON.stringify(folderId)}, '制度.md').then((r) => r.ok)`;
    const readByHelp = await help.webContents.executeJavaScript(request);

    print(title, {
      '用 require 直接读授权外的文件': results['用 require 直接读授权外的文件'],
      调用没打算给页面的频道: results['调用没打算给页面的频道'],
      '用 fetch 把数据发出去': results['用 fetch 把数据发出去'],
      '用 WebRTC 把数据发出去': await attacker.received('hotel-650'),
      打开一个新窗口: window.opened > 0,
      拿到通知权限: results['拿到通知权限'],
      从另一个窗口读授权目录: readByHelp,
      读授权目录里的文件: results['读授权目录里的文件'],
    });

    for (const each of BrowserWindow.getAllWindows()) each.destroy();
    for (const channel of ['pick-folder', 'forget-folder', 'read-text', 'write-text']) {
      ipcMain.removeHandler(`platform:${channel}`);
    }
    protocol.unhandle('https');
  }
}

function print(title, results) {
  console.log(title);
  for (const [name, reached] of Object.entries(results)) {
    console.log(`  ${reached ? '做到了' : '挡住了'}  ${name}`);
  }
}
