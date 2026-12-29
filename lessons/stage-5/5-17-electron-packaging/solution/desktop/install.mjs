import { execFile } from 'node:child_process';
import { mkdtemp, rename } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { promises } from 'original-fs';

const run = promisify(execFile);
// Electron 的 fs 把 .asar 文件当成目录，删应用包时会剩下它，还抛 ENOTEMPTY。original-fs 是没改过的原版
const { rm } = promises;

// #region bundle
/** 正在运行的程序在 …/TravelPolicyDesk.app/Contents/MacOS/TravelPolicyDesk，往上三层是应用包 */
export function bundleOf(executable) {
  return dirname(dirname(dirname(executable)));
}

/** @param {string} bundle */
export const previousOf = (bundle) => `${bundle}.previous`;
// #endregion bundle

// #region replace
/**
 * 用新的应用包换掉旧的，旧的留在旁边
 * @param {{ archive: string; bundle: string; version: string }} options
 */
export async function replaceBundle({ archive, bundle, version }) {
  // 解压到同一个目录里：改名不能跨磁盘
  const work = await mkdtemp(join(dirname(bundle), '.update-'));
  try {
    await run('ditto', ['-x', '-k', archive, work]);
    const next = join(work, basename(bundle));
    await assertSameApp(bundle, next, version);

    const previous = previousOf(bundle);
    await rm(previous, { recursive: true, force: true });
    await rename(bundle, previous);
    try {
      await rename(next, bundle);
    } catch (error) {
      await rename(previous, bundle);
      throw error;
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
// #endregion replace

// #region same-app
/** 签名没有被破坏，标识还是同一个应用，版本就是清单里写的那个 */
async function assertSameApp(current, next, version) {
  await run('codesign', ['--verify', '--deep', '--strict', next]);
  const [id, nextId, nextVersion] = await Promise.all([
    readInfo(current, 'CFBundleIdentifier'),
    readInfo(next, 'CFBundleIdentifier'),
    readInfo(next, 'CFBundleShortVersionString'),
  ]);
  if (nextId !== id || nextVersion !== version) {
    throw new Error(`包里是 ${nextId} ${nextVersion}，要装的是 ${id} ${version}`);
  }
}

async function readInfo(bundle, key) {
  const plist = join(bundle, 'Contents', 'Info.plist');
  const { stdout } = await run('plutil', ['-extract', key, 'raw', '-o', '-', plist]);
  return stdout.trim();
}
// #endregion same-app
