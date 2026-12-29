import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startReleaseServer } from '../src/release-server.ts';
import { buildApp, findElectronZip } from './build-app.mjs';

/** 加 --auto 时不显示窗口，自动走一遍，走完就退出 */
const auto = process.argv.includes('--auto');
/** 加 --tamper 时，服务器发出的包被改过一个字节 */
const tamper = process.argv.includes('--tamper');

const electronZipDir = await findElectronZip().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
const root = await mkdtemp(join(tmpdir(), 'mll-5-17-lab-'));
const server = await startReleaseServer();
const updates = { feed: server.feed, publicKey: server.publicKey };
const signal = AbortSignal.timeout(auto ? 120_000 : 2 ** 31 - 1);
const timeoutText = [
  '等了 2 分钟，更新还没有走完。',
  '如果已经换成 1.10.0 重新启动，这个命令停不了它：打开「活动监视器」，退出 TravelPolicyDesk。',
].join('\n');
/** 启动的旧版应用 */
let child;
process.once('SIGINT', () => void finish(130));

try {
  // #region lab
  console.log('打包 1.9.0 和 1.10.0…');
  const [oldApp, newApp] = [
    await buildApp({ output: join(root, 'old'), electronZipDir, updates }),
    await buildApp({ output: join(root, 'new'), electronZipDir, updates, version: '1.10.0' }),
  ];
  server.publish(new Uint8Array(await readFile(newApp.archive)));
  if (tamper) server.behave('tampered');
  // #endregion lab

  const profile = join(root, 'profile');
  const log = join(root, 'lab.log');
  await mkdir(profile);
  await writeFile(log, '');
  const program = join(oldApp.app, 'Contents/MacOS/TravelPolicyDesk');
  const args = [`--profile=${profile}`, ...(auto ? [`--lab-log=${log}`] : [])];
  const link = 'mll-workbench://policy/travel/expense-policy?version=2';
  child = spawn(program, [...args, link], { stdio: ['ignore', 'inherit', 'inherit'] });
  child.once('error', (error) => console.error(error.message));

  if (auto) {
    await waitForEnd(log);
    console.log((await readFile(log, 'utf8')).trim());
  } else {
    console.log(
      `更新源 ${server.feed}\n窗口里先登录，再检查、下载、安装。看完先关窗口，再按 Ctrl+C。`,
    );
    await sleep(2 ** 31 - 1, undefined, { signal });
  }
  await finish(0);
} catch (error) {
  console.error(error.name === 'AbortError' ? timeoutText : error.message);
  await finish(1);
}

/** 新版的页面起来，或者更新在某一步停下，都算走完 */
async function waitForEnd(log) {
  for (;;) {
    const lines = await readFile(log, 'utf8');
    if (/1\.10\.0 的页面已经可用[\s\S]*更新 none|更新 failed|启动失败/.test(lines)) break;
    await sleep(200, undefined, { signal });
  }
  // 等应用退干净，再删它所在的目录
  await sleep(1_500);
}

async function finish(code) {
  await stopApp();
  await server.close();
  // 打开过的应用会登记在系统里，删掉之前先注销
  await unregister(join(root, `old/TravelPolicyDesk-darwin-${process.arch}/TravelPolicyDesk.app`));
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exit(code);
}

/** 应用还开着就让它退出。等它退干净，再删它所在的目录 */
async function stopApp() {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  const force = setTimeout(() => child.kill('SIGKILL'), 5_000);
  await exited;
  clearTimeout(force);
}

function unregister(bundle) {
  const tool =
    '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
  // 没登记过时它会报错，不用管
  return new Promise((resolve) => execFile(tool, ['-u', bundle], () => resolve()));
}
