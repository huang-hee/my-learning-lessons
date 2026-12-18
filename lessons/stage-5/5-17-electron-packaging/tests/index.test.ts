import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type * as Packaging from '../solution/src/packaging.ts';
import type * as PolicyLink from '../solution/src/policy-link.ts';
import type * as Update from '../solution/src/update.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '../solution');
const { packageOptions } = (await import(join(target, 'src', 'packaging.ts'))) as typeof Packaging;
const { createPolicyInbox, parsePolicyLink } = (await import(
  join(target, 'src', 'policy-link.ts')
)) as typeof PolicyLink;
const { decideUpdate } = (await import(join(target, 'src', 'update.ts'))) as typeof Update;

function explain(context: string, expected: unknown, actual: string): string {
  return `发生了什么：${context}\n期望什么：${JSON.stringify(expected)}\n实际是什么：${actual}`;
}

function evaluate<T>(run: () => T, expected: unknown, context: string): T {
  try {
    return run();
  } catch (error) {
    throw new Error(explain(context, expected, `抛出异常 ${String(error)}`), { cause: error });
  }
}

function check(run: () => unknown, expected: unknown, context: string): void {
  const actual = evaluate(run, expected, context);
  expect(actual, explain(context, expected, JSON.stringify(actual) ?? '未返回值')).toEqual(
    expected,
  );
}

const input = {
  stage: '/tmp/stage-17',
  output: '/tmp/output-17',
  cache: '/tmp/cache-17',
  arch: 'x64',
  electronVersion: '45.7.0',
} as const;

type AsarOptions = Exclude<ReturnType<typeof packageOptions>['asar'], boolean | undefined>;

test('打包使用暂存目录并把资源归档输出到临时目录', async () => {
  const directories = { dir: input.stage, out: input.output, cache: input.cache };
  const context = '打包器收到互相独立的暂存目录、输出目录和下载缓存';
  const { dir, out, asar, download } = evaluate(() => packageOptions(input), directories, context);
  check(() => ({ dir, out, cache: download?.cacheRoot }), directories, context);

  // 用 Packager 自己依赖的归档器验包，无需下载 Electron。
  const packagerRequire = createRequire(
    createRequire(import.meta.url).resolve('@electron/packager'),
  );
  const { createPackageWithOptions, statFile } = packagerRequire('@electron/asar') as {
    createPackageWithOptions: (
      stage: string,
      archive: string,
      options: AsarOptions,
    ) => Promise<void>;
    statFile: (archive: string, file: string) => { unpacked?: boolean };
  };
  const archiveContext = '用返回的 ASAR 选项归档课堂暂存文件';
  const expected = '至少一份课堂资源写进 app.asar';
  if (asar === false) {
    throw new Error(explain(archiveContext, expected, '显式关闭了 ASAR'));
  }
  const root = await mkdtemp(join(tmpdir(), 'mll-5-17-asar-'));
  try {
    const stage = join(root, 'stage');
    const archive = join(root, 'app.asar');
    const resources = [
      'desktop/main.mjs',
      'desktop/preload.cjs',
      'desktop/index.html',
      'desktop/view.mjs',
      'desktop/style.css',
      'src/update.mjs',
      'src/policy-link.mjs',
      'src/scenarios.mjs',
    ];
    await mkdir(join(stage, 'desktop'), { recursive: true });
    await mkdir(join(stage, 'src'));
    await Promise.all(
      ['package.json', ...resources].map((file) => writeFile(join(stage, file), '课堂暂存资源')),
    );
    // 样本没有 .node 文件，true 或省略选项时的原生模块解包规则不会命中。
    await createPackageWithOptions(stage, archive, asar === true || asar === undefined ? {} : asar);
    if (!resources.some((file) => !statFile(archive, file).unpacked)) {
      throw new Error('所有课堂资源都落在 app.asar.unpacked');
    }
  } catch (error) {
    throw new Error(explain(archiveContext, expected, String(error)), { cause: error });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('桌面包固定应用身份并沿用给定的运行时与 CPU 架构', () => {
  for (const selected of [input, { ...input, arch: 'arm64', electronVersion: '45.6.2' } as const]) {
    check(
      () => {
        const { platform, arch, electronVersion, name, appBundleId } = packageOptions(selected);
        return { platform, arch, electronVersion, name, appBundleId };
      },
      {
        platform: 'darwin',
        arch: selected.arch,
        electronVersion: selected.electronVersion,
        name: 'TravelPolicyDesk',
        appBundleId: 'dev.mll.travel-policy-desk',
      },
      '同一应用在两种架构上打包时保留应用名与 Bundle ID，运行时来自输入',
    );
  }
});

const installed = {
  platform: 'darwin',
  arch: 'arm64',
  channel: 'stable',
  version: '1.9.0',
} as const;

test('按数值逐段比较版本，只提供比已安装版本新的更新', () => {
  for (const [version, expected] of [
    ['1.10.0', { status: 'available', version: '1.10.0' }],
    ['1.999999999.0', { status: 'available', version: '1.999999999.0' }],
    ['1.9.1', { status: 'available', version: '1.9.1' }],
    ['2.0.0', { status: 'available', version: '2.0.0' }],
    ['1.9.0', { status: 'up-to-date' }],
    ['1.8.9', { status: 'up-to-date' }],
    ['0.99.0', { status: 'up-to-date' }],
  ] as const) {
    check(
      () => decideUpdate(installed, { ...installed, version }),
      expected,
      `已安装 1.9.0，更新源返回 ${version}`,
    );
  }
});

test('平台、架构、渠道任意一项不匹配就不提供更新', () => {
  for (const recordChange of [
    { version: '1.10.0', platform: 'win32' },
    { version: '1.10.0', arch: 'x64' },
    { version: '1.10.0', channel: 'beta' },
    { version: '1.8.0', arch: 'x64' },
    { version: '1.9.0', channel: 'beta' },
  ]) {
    check(
      () => decideUpdate(installed, { ...installed, ...recordChange }),
      { status: 'incompatible' },
      `收到安装目标不一致的更新记录 ${JSON.stringify(recordChange)}`,
    );
  }
});

test('更新记录缺字段、字段无效或版本格式不兼容时报告无效记录', () => {
  const { arch, ...missingArch } = installed;
  for (const value of [
    null,
    '1.10.0',
    {},
    missingArch,
    { ...installed, platform: 'unknown' },
    { ...installed, arch: arch.toUpperCase() },
    { ...installed, channel: 'preview' },
    ...['2.0', '02.0.1', '2.0.0-beta.1', '2.0.0 ', '1.1000000000.0'].map((version) => ({
      ...installed,
      version,
    })),
  ]) {
    check(
      () => decideUpdate(installed, value),
      { status: 'invalid' },
      `更新源返回无效记录 ${JSON.stringify(value)}`,
    );
  }
  check(
    () => decideUpdate({ ...installed, version: 'dev' }, installed),
    { status: 'invalid' },
    '本地版本不能按本课的三段数字格式比较',
  );
});

const base = 'mll-workbench://policy/travel/expense-policy';
const route = { kbId: 'travel', docId: 'expense-policy' };

test('只把规范的制度链接转换成包含知识库、文档与版本的路由', () => {
  for (const version of [2, 3]) {
    check(
      () => parsePolicyLink(`${base}?version=${version}`),
      { ...route, version },
      '链接命中受支持的历史版本',
    );
  }
  for (const raw of [
    undefined,
    '',
    '任意文本',
    'https://policy/travel/expense-policy?version=2',
    'mll-workbench://other/travel/expense-policy?version=2',
    'mll-workbench://policy/finance/expense-policy?version=2',
    'mll-workbench://policy/travel/other?version=2',
    'mll-workbench://policy/ignored/../travel/expense-policy?version=2',
    'mll-workbench://user@policy/travel/expense-policy?version=2',
    'mll-workbench://policy:80/travel/expense-policy?version=2',
    base,
    `${base}?version=4`,
    `${base}?version=%32`,
    `${base}?version=2&version=3`,
    `${base}?version=2&open=file:///`,
    `${base}?version=2#fragment`,
    `${base}?version=2\n`,
  ]) {
    check(() => parsePolicyLink(raw), null, `打开不合约定的链接 ${JSON.stringify(raw)}`);
  }
});

test('保留窗口就绪前收到的最新合法路由且坏链接不会覆盖它', () => {
  const inbox = evaluate(createPolicyInbox, '创建独立的收件箱', '准备接收打开事件');
  check(() => inbox.current(), null, '调用方尚未接收到打开事件');
  check(() => inbox.accept(`${base}?version=3`), true, '窗口还没就绪，先收到合法链接');
  check(() => inbox.accept('file:///'), false, '又收到无效链接');
  check(() => inbox.current(), { ...route, version: 3 }, '窗口就绪时依然能回读第 3 版');
  check(() => inbox.accept(`${base}?version=2`), true, '用户随后打开第 2 版');
  check(() => inbox.current(), { ...route, version: 2 }, '按最新打开操作导航，不挑最大的版本号');
  check(() => createPolicyInbox().current(), null, '另外创建的收件箱不会共享之前的打开记录');
});
