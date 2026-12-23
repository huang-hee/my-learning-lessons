import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const EXECUTABLES = /** @type {Record<string, string>} */ ({
  darwin: 'Electron.app/Contents/MacOS/Electron',
  win32: 'electron.exe',
  linux: 'electron',
});

/**
 * 找到已经装好的 Electron 程序。
 * 不写 import 'electron'：那个入口找不到程序时会自己联网下载。
 */
export function findElectron(
  manifest = createRequire(import.meta.url).resolve('electron/package.json'),
  override = process.env.ELECTRON_OVERRIDE_DIST_PATH,
) {
  const directory = override ?? join(dirname(manifest), 'dist');
  const executable = join(directory, EXECUTABLES[process.platform] ?? 'electron');
  if (!existsSync(executable)) return { missing: executable };

  const wanted = /** @type {{ version: string }} */ (JSON.parse(readFileSync(manifest, 'utf8')));
  const versionFile = join(directory, 'version');
  const installed = existsSync(versionFile) ? readFileSync(versionFile, 'utf8').trim() : '未知';
  // 另外指定了目录时由使用者负责，默认位置的版本必须和依赖声明一致
  if (!override && installed.replace(/^v/, '') !== wanted.version) return { missing: executable };
  return { executable };
}

/** 没有装好就说明原因并退出，任何情况下都不下载 */
export function requireElectron() {
  const found = findElectron();
  if (found.executable !== undefined) return found.executable;
  console.error(
    [
      '这台电脑还没有 Electron 运行时，窗口打不开。',
      `没有找到：${found.missing}`,
      '课程命令不会自动下载。确认可以联网后，在仓库根目录执行一次：',
      '  pnpm --dir lessons/stage-5/5-16-electron-ipc exec install-electron',
      '判题不需要它：pnpm lesson test 5.16 照常可用。',
    ].join('\n'),
  );
  process.exit(1);
}
