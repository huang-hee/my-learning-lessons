import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { downloadPackage, verifyPackage } from './download.ts';
import { readManifest } from './manifest.ts';
import { createLinkInbox } from './policy-link.ts';
import { startReleaseServer, type Delivery } from './release-server.ts';
import type { InstalledApp } from './update.ts';
import { createUpdater, type UpdateState } from './updater.ts';

const installed: InstalledApp = {
  version: '1.9.0',
  platform: 'darwin',
  arch: process.arch === 'x64' ? 'x64' : 'arm64',
  channel: 'stable',
  installId: 'demo-device',
};
const link = 'mll-workbench://policy/travel/expense-policy';
const directory = await mkdtemp(join(tmpdir(), 'mll-5-17-demo-'));
// 用 1 MB 的数据代替真正的安装包，这里只看下载和核对
const server = await startReleaseServer();
const file = server.publish(new Uint8Array(1024 * 1024).fill(7));

try {
  console.log('第一幕 · 从 1.9.0 更新到 1.10.0');
  const updater = createUpdater({
    installed,
    loadManifest: async () =>
      readManifest(await (await fetch(server.feed)).text(), server.publicKey),
    download: (wanted, onProgress) =>
      downloadPackage(wanted, { directory, idleMs: 300, totalMs: 5_000, onProgress }),
    install: (path, release) => verifyPackage(path, release.file),
    onChange: report,
  });
  await updater.check();
  await Promise.all([updater.download(), updater.download()]);
  await updater.install();
  console.log('点了两次下载，服务器收到', server.downloads(), '次请求');

  console.log('\n第二幕 · 服务器不老实');
  const behaviours: [Delivery, string][] = [
    ['tampered', '第一个字节被改过'],
    ['endless', '一直发，不停'],
    ['silent', '发了一半，不再说话'],
    ['cut', '发了一半，断开连接'],
    ['normal', '恢复正常'],
  ];
  await rm(directory, { recursive: true, force: true });
  for (const [delivery, label] of behaviours) {
    server.behave(delivery);
    const result = await Promise.race([
      downloadPackage(file, { directory, idleMs: 300 }).then(
        () => '留下了这个包',
        (error: Error) => `放弃：${error.message}`,
      ),
      sleep(2_000, '等了 2 秒还没有结束'),
    ]);
    const files = await readdir(directory).catch(() => []);
    console.log(`${label} → ${result}，目录里有 ${files.length} 个文件`);
    await rm(directory, { recursive: true, force: true });
  }

  console.log('\n第三幕 · 链接来得比窗口早');
  const inbox = createLinkInbox((route) => console.log('打开', route));
  console.log('收到第 2 版的链接 →', inbox.accept(`${link}?version=2`));
  console.log('收到带多余参数的链接 →', inbox.accept(`${link}?version=3&approve=1`));
  inbox.setReady('window', true);
  console.log('窗口好了，还没登录');
  inbox.setReady('account', true);
} finally {
  await server.close();
  await rm(directory, { recursive: true, force: true });
}

function report(state: UpdateState) {
  // 进度会报很多次，只打印收完的那一次
  if (state.step === 'downloading' && state.received < file.size) return;
  console.log(' ', state.step, 'code' in state ? state.code : '');
}
