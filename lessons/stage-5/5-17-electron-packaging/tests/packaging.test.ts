import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Options } from '@electron/packager';
import { test } from 'vitest';
import { compare, outcome, packageOptions, withDirectory } from './support.ts';

const input = {
  stage: '/tmp/stage-17',
  output: '/tmp/output-17',
  electronZipDir: '/tmp/electron-17',
  arch: 'x64',
  electronVersion: '45.7.0',
  env: {},
} as const;

const options = (env: Record<string, string> = {}) =>
  outcome(() => packageOptions({ ...input, env })) as Promise<Options>;

test('打包只读暂存目录，代码归档成 app.asar，运行时来自核对过的目录', async () => {
  const { dir, out, electronZipDir, asar } = await options();
  compare(
    { dir, out, electronZipDir },
    { dir: input.stage, out: input.output, electronZipDir: input.electronZipDir },
    '给出暂存目录、输出目录和放着 Electron 压缩包的目录，看打包选项用了哪些',
  );
  compare(asar === undefined || asar === false, false, '看 asar 有没有关着（不写也是关着）');

  // 用 Packager 自己的归档器验一次：选项可能把所有文件都排除在归档外
  const { createPackageWithOptions, statFile } = createRequire(
    createRequire(import.meta.url).resolve('@electron/packager'),
  )('@electron/asar') as {
    createPackageWithOptions: (from: string, to: string, options: object) => Promise<void>;
    statFile: (archive: string, file: string) => { unpacked?: boolean };
  };
  await withDirectory(async (directory) => {
    const stage = join(directory, 'stage');
    const archive = join(directory, 'app.asar');
    const files = [join('desktop', 'main.mjs'), join('src', 'updater.js')];
    for (const file of files) {
      await mkdir(join(stage, file, '..'), { recursive: true });
      await writeFile(join(stage, file), '// 应用代码');
    }
    await createPackageWithOptions(stage, archive, typeof asar === 'object' ? asar : {});
    compare(
      files.map((file) => statFile(archive, file).unpacked === true),
      [false, false],
      '用给出的 asar 选项归档 desktop/main.mjs 和 src/updater.js，看它们是不是被留在归档外面',
    );
  });
});

test('应用名和标识固定，版本和架构来自输入，并登记 mll-workbench 协议', async () => {
  for (const change of [
    { arch: 'x64', electronVersion: '45.7.0' },
    { arch: 'arm64', electronVersion: '45.6.2' },
  ] as const) {
    const result = await outcome(() => packageOptions({ ...input, ...change }));
    const { platform, name, appBundleId, arch, electronVersion, protocols } = result as Options;
    compare(
      { platform, name, appBundleId, arch, electronVersion },
      {
        platform: 'darwin',
        name: 'TravelPolicyDesk',
        appBundleId: 'dev.mll.travel-policy-desk',
        ...change,
      },
      `给 ${change.arch}、Electron ${change.electronVersion} 打包`,
    );
    compare(
      protocols?.flatMap(({ schemes }) => schemes),
      ['mll-workbench'],
      '看应用登记了哪些协议。没有登记时，点链接打不开应用',
    );
  }
});

test('没有证书时用临时签名，正式发布时签名和公证必须配齐，签名失败就停下', async () => {
  const practice = await options();
  const signature = practice.osxSign === true ? undefined : practice.osxSign;
  const perFile = signature?.optionsForFile?.('/tmp/TravelPolicyDesk', { platform: 'darwin' });
  compare(
    {
      identity: signature?.identity,
      identityValidation: signature?.identityValidation,
      continueOnError: signature?.continueOnError,
      hardenedRuntime: perFile?.hardenedRuntime,
      notarize: practice.osxNotarize ?? null,
    },
    {
      identity: '-',
      identityValidation: false,
      continueOnError: false,
      hardenedRuntime: false,
      notarize: null,
    },
    '没有设置任何签名用的环境变量，看临时签名的选项',
  );

  const identity = 'Developer ID Application: Example (TEAM123456)';
  const both = { MAC_SIGN_IDENTITY: identity, MAC_NOTARY_PROFILE: 'mll-notary' };
  const release = await options(both);
  const official = release.osxSign === true ? undefined : release.osxSign;
  compare(
    {
      identity: official?.identity,
      continueOnError: official?.continueOnError,
      hardenedRuntime:
        official?.optionsForFile?.('/tmp/TravelPolicyDesk', { platform: 'darwin' })
          .hardenedRuntime ?? true,
      notarize: release.osxNotarize,
    },
    {
      identity,
      continueOnError: false,
      hardenedRuntime: true,
      notarize: { keychainProfile: 'mll-notary' },
    },
    '签名和公证的环境变量都设置了，看正式发布的选项',
  );

  for (const name of ['MAC_SIGN_IDENTITY', 'MAC_NOTARY_PROFILE'] as const) {
    const result = await outcome(() => packageOptions({ ...input, env: { [name]: both[name] } }));
    compare(
      typeof result === 'string' ? '停下并报错' : '继续打包',
      '停下并报错',
      `只设置了 ${name}，另一个忘了`,
    );
  }
});
