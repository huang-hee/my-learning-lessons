import { readdir, readFile, writeFile } from 'node:fs/promises';
import { test } from 'vitest';
import type { ReleaseManifest } from '../solution/src/manifest.ts';
import type { UpdaterParts, UpdateState } from '../solution/src/updater.ts';
import { withPackageSource, type Behaviour, type PackageSource } from './package-source.ts';
import {
  compare,
  createUpdater,
  downloadPackage,
  outcome,
  UpdateError,
  verifyPackage,
  withDirectory,
} from './support.ts';

const withSource = (run: (source: PackageSource, directory: string) => Promise<void>) =>
  withPackageSource((source) => withDirectory((directory) => run(source, directory)));

test('下载的包核对过大小和摘要才留下，留下的包不重复下载，安装前能再核对一遍', () =>
  withSource(async ({ file, content, behave, requests }, directory) => {
    const progress: number[] = [];
    const download = () =>
      outcome(() =>
        downloadPackage(file, { directory, onProgress: (received) => progress.push(received) }),
      );

    behave('tampered');
    compare(await download(), '抛出 corrupt', '下载途中有一个字节被改过');
    compare(await readdir(directory), [], '改过的包被拒绝之后，看目录里还有什么');

    behave('normal');
    progress.length = 0;
    const path = await download();
    const saved = await readFile(path).catch(() => Buffer.alloc(0));
    compare(saved.equals(content), true, '服务器恢复正常，再下载一次，核对存下来的内容');
    compare((await readdir(directory)).length, 1, '下载完，数一数目录里有几个文件');
    compare(progress.at(-1), file.size, '看最后一次进度报的是多少字节');

    const before = requests();
    compare(await download(), path, '已经下载好了，再调用一次');
    compare(requests() - before, 0, '包还是好的，数一数又发了几次下载请求');

    compare(await outcome(() => verifyPackage(path, file)), undefined, '安装前核对完好的包');
    const changed = Buffer.from(content);
    changed[5] = (changed[5] ?? 0) ^ 1;
    await writeFile(path, changed);
    compare(
      await outcome(() => verifyPackage(path, file)),
      '抛出 corrupt',
      '放了几天，磁盘上的包被改过一个字节，大小没变，安装前核对',
    );
    await download();
    compare((await readFile(path)).equals(content), true, '磁盘上的包坏了，重新下载');
  }));

test('服务器一直发、不再发、发得太慢或中途断开时放弃下载，不留下半个文件', () =>
  withSource(async ({ file, behave }, directory) => {
    const cases: [Behaviour, string, string, { idleMs?: number; totalMs?: number }][] = [
      ['endless', 'too_large', '服务器一直发，比清单写的大得多', {}],
      ['silent', 'stalled', '发了一半就不再说话，空闲上限 200 毫秒', { idleMs: 200 }],
      [
        'slow',
        'stalled',
        '每 25 毫秒发一个字节，空闲上限 4 秒，总时长上限 300 毫秒',
        { idleMs: 4000, totalMs: 300 },
      ],
      ['cut', 'network', '发了一半，连接断开', {}],
      ['error', 'network', '服务器返回 503 和一页很长的说明', {}],
    ];
    for (const [behaviour, code, action, limits] of cases) {
      behave(behaviour);
      const result = await outcome(() => downloadPackage(file, { directory, ...limits }), 3);
      compare(result, `抛出 ${code}`, action);
      compare(await readdir(directory), [], `${action}。放弃之后看目录里还有什么`);
    }
    behave('normal');
    const path = await outcome(() => downloadPackage(file, { directory }));
    compare(await outcome(() => verifyPackage(path, file)), undefined, '服务器恢复之后再下载');
  }));

const file = {
  platform: 'darwin',
  arch: 'arm64',
  url: 'http://127.0.0.1:9/package.zip',
  size: 100,
  sha256: 'ab'.repeat(32),
} as const;
const manifest: ReleaseManifest = {
  version: '1.10.0',
  channel: 'stable',
  minimumVersion: '1.0.0',
  rollout: 100,
  notes: '说明',
  files: [file],
};

/** 每个动作都记下来，要它失败时先放一个错误 */
function harness(changes: Partial<ReleaseManifest> = {}) {
  const calls: string[] = [];
  const steps: string[] = [];
  const problems: { check?: Error; download?: Error; install?: Error } = {};
  const act = async (name: 'check' | 'download' | 'install', detail = '') => {
    calls.push(name + detail);
    await new Promise((resolve) => setImmediate(resolve));
    const problem = problems[name];
    if (problem !== undefined) throw problem;
  };
  const parts: UpdaterParts = {
    installed: {
      version: '1.9.0',
      platform: 'darwin',
      arch: 'arm64',
      channel: 'stable',
      installId: 'device-1',
    },
    loadManifest: async () => {
      await act('check');
      return { ...manifest, ...changes };
    },
    download: async (_file, onProgress) => {
      onProgress(40);
      await act('download');
      onProgress(100);
      return '/updates/package.zip';
    },
    install: (path, release) => act('install', ` ${path} ${release.version}`),
    onChange: (state) => {
      const text = describe(state);
      if (steps.at(-1) !== text) steps.push(text);
    },
  };
  return { updater: createUpdater(parts), calls, steps, problems };
}

function describe(state: UpdateState) {
  if (state.step === 'failed') return `failed ${state.code}，重来用 ${state.retry}`;
  if (state.step === 'none') return `none ${state.reason}`;
  if (state.step === 'downloading') return `downloading ${state.received}`;
  return state.step;
}

test('更新按检查、下载、安装依次进行，重复点击不会做第二遍', async () => {
  const early = harness();
  await outcome(() => early.updater.download());
  await outcome(() => early.updater.install());
  compare(early.calls, [], '还没有检查，就点了下载和安装');

  const { updater, calls, steps } = harness();
  await outcome(() => Promise.all([updater.check(), updater.check()]));
  compare(calls, ['check'], '连点两次「检查更新」');
  await outcome(() => updater.install());
  compare(calls, ['check'], '还没有下载就点了安装');
  await outcome(() => Promise.all([updater.download(), updater.check(), updater.download()]));
  compare(calls, ['check', 'download'], '连点两次「下载」，中间又点了一次「检查更新」');
  await outcome(() => updater.check());
  compare(updater.state().step, 'ready', '已经下载好，又点了一次「检查更新」');
  await outcome(() => Promise.all([updater.install(), updater.install()]));
  compare(calls, ['check', 'download', 'install /updates/package.zip 1.10.0'], '连点两次「安装」');
  compare(
    steps.filter((step) => step !== 'downloading 0'),
    ['checking', 'available', 'downloading 40', 'downloading 100', 'ready', 'installing'],
    '从头到尾，页面收到的状态',
  );

  const latest = harness({ version: '1.9.0' });
  await outcome(() => latest.updater.check());
  await outcome(() => latest.updater.download());
  compare(
    { calls: latest.calls, steps: latest.steps },
    { calls: ['check'], steps: ['checking', 'none up-to-date'] },
    '已经是最新版本，又点了下载',
  );
});

test('每一步失败都给出原因，并且能从失败的那一步重来', async () => {
  const { updater, calls, steps, problems } = harness();
  const last = () => steps.at(-1);

  problems.check = new UpdateError('untrusted');
  await outcome(() => updater.check());
  compare(last(), 'failed untrusted，重来用 check', '清单的签名不对');
  problems.check = undefined;
  await outcome(() => updater.check());
  compare(last(), 'available', '更新源恢复之后，再检查一次');

  problems.download = new UpdateError('network');
  await outcome(() => updater.download());
  compare(last(), 'failed network，重来用 download', '下载到一半断线');
  await outcome(() => updater.install());
  compare(last(), 'failed network，重来用 download', '下载失败之后点安装');
  problems.download = undefined;
  await outcome(() => updater.download());
  compare(last(), 'ready', '网络恢复，不重新检查，直接再下载');

  problems.install = new UpdateError('install_failed');
  await outcome(() => updater.install());
  compare(last(), 'failed install_failed，重来用 install', '换程序时没有权限');
  problems.install = new UpdateError('corrupt');
  calls.length = 0;
  await outcome(() => updater.install());
  compare(calls.length, 1, '再点一次安装，数一数做了几件事。包已经下载好，不用再下载');
  compare(last(), 'failed corrupt，重来用 download', '安装前核对，发现包坏了');
  calls.length = 0;
  await outcome(() => updater.install());
  compare(calls, [], '包坏了要重新下载，这时又点了一次安装');
  problems.install = new TypeError('代码写错了');
  await outcome(() => updater.download());
  await outcome(() => updater.install());
  compare(last(), 'failed unexpected，重来用 install', '安装时抛出的不是 UpdateError');
});
