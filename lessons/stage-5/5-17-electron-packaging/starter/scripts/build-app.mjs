import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { packager } from '@electron/packager';
import ts from 'typescript';
import { packageOptions } from '../src/packaging.ts';

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const root = join(import.meta.dirname, '..');
const { version: electronVersion } = require('electron/package.json');

/** 运行时要用的模块。打包选项、示例和测试都不进应用 */
const MODULES = [
  'download',
  'manifest',
  'policy-link',
  'update',
  'update-error',
  'updater',
  'version',
];

/**
 * 打一个 .app 和一个 ZIP
 * @param {{ output: string; electronZipDir: string; version?: string; updates?: object }} options
 */
export async function buildApp({ output, electronZipDir, version, updates }) {
  // #region stage
  const stage = join(output, 'stage');
  await mkdir(join(stage, 'src'), { recursive: true });
  await cp(join(root, 'desktop'), join(stage, 'desktop'), { recursive: true });
  for (const name of MODULES) {
    const source = await readFile(join(root, 'src', `${name}.ts`), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2024,
        module: ts.ModuleKind.ESNext,
        rewriteRelativeImportExtensions: true,
      },
    });
    await writeFile(join(stage, 'src', `${name}.js`), outputText);
  }
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const appPackage = { ...manifest, version: version ?? manifest.version, updates };
  await writeFile(join(stage, 'package.json'), JSON.stringify(appPackage, null, 2));
  // #endregion stage

  // #region package
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const options = packageOptions({
    stage,
    output,
    electronZipDir,
    arch,
    electronVersion,
    env: process.env,
  });
  // 少了压缩包目录，Packager 会自己联网下载
  if (options.electronZipDir !== electronZipDir) {
    throw new Error('packageOptions 没有带上 electronZipDir，先完成课文的第一步');
  }
  const [directory] = await packager(options);
  if (!directory) throw new Error('Packager 没有给出产物，检查 packageOptions 的 platform 和 arch');
  const app = join(directory, 'TravelPolicyDesk.app');
  const archive = join(output, `TravelPolicyDesk-${appPackage.version}-mac-${arch}.zip`);
  await run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, archive]);
  // #endregion package
  return { app, archive, version: appPackage.version };
}

// #region electron-zip
/** 找到本机已有的 Electron 压缩包，核对摘要。没有就说明原因，不自己下载 */
export async function findElectronZip() {
  if (process.platform !== 'darwin') {
    throw new Error('打包脚本要用 macOS 自带的 ditto 和 codesign，请在 macOS 上运行');
  }
  const name = `electron-v${electronVersion}-darwin-${process.arch}.zip`;
  const cache = process.env.electron_config_cache ?? join(homedir(), 'Library/Caches/electron');
  const folders = await readdir(cache).catch(() => []);
  const candidates = [
    process.env.ELECTRON_ZIP_DIR,
    ...folders.map((folder) => join(cache, folder)),
  ];
  const expected = require('electron/checksums.json')[name];

  for (const directory of candidates) {
    if (!directory) continue;
    const content = await readFile(join(directory, name)).catch(() => null);
    if (!content) continue;
    if (createHash('sha256').update(content).digest('hex') === expected) return directory;
    throw new Error(`${join(directory, name)} 和 Electron 公布的摘要不一致，删掉后重新下载`);
  }
  throw new Error(
    [
      `没有找到 ${name}（约 120 MB）。打包命令不会自动下载。`,
      '确认可以联网后，在仓库根目录执行一次：',
      '  pnpm --dir lessons/stage-5/5-17-electron-packaging exec install-electron',
      '已经有这个文件的话，用环境变量 ELECTRON_ZIP_DIR 指出它所在的目录。',
    ].join('\n'),
  );
}
// #endregion electron-zip
