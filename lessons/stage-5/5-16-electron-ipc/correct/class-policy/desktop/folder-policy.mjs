import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PlatformError } from './platform-error.mjs';

const reject = () => new PlatformError('PATH_REJECTED');

// 除了可见字符和普通空格，别的一律不收；设备名用一张表
const IGNORABLE = /\p{DI}/u; // 有几个归在字母里，单独排除
const VISIBLE = /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]+$/u;
const DEVICES = new Set(['con', 'prn', 'aux', 'nul']);
/** @param {string} name */
function isDevice(name) {
  const stem = String(name.split('.')[0]).toLowerCase();
  return DEVICES.has(stem) || /^(com|lpt)\d$/.test(stem);
}

class FolderPolicy {
  /** @type {Record<string, { root: string, ino: number, dev: number }>} */
  #roots = {};
  #notify;

  /** @param {{ onLost?: () => void }} [options] */
  constructor(options) {
    this.#notify = options?.onLost;
  }

  /** @param {string} directory */
  async grant(directory) {
    const root = await fs.realpath(directory);
    const folderId = randomBytes(16).toString('hex');
    const { ino, dev } = await fs.lstat(root);
    this.#roots[folderId] = { root, ino, dev };
    return { folderId, name: path.basename(root) };
  }

  /** @param {unknown} folderId */
  revoke(folderId) {
    delete this.#roots[String(folderId)];
  }

  revokeAll() {
    this.#roots = {};
  }

  /**
   * @param {unknown} folderId
   * @param {unknown} request
   */
  async locate(folderId, request) {
    const id = String(folderId);
    const saved = Object.hasOwn(this.#roots, id) ? this.#roots[id] : undefined;
    if (!saved) throw new PlatformError('FOLDER_NOT_GRANTED');
    const { root } = saved;
    const now = await fs.lstat(root).catch(() => undefined);
    if (now?.ino !== saved.ino || now.dev !== saved.dev) {
      this.revoke(id);
      this.#notify?.();
      throw new PlatformError('FOLDER_NOT_GRANTED');
    }

    const wanted = String(request);
    if (path.win32.parse(wanted).root !== '' || path.isAbsolute(wanted)) throw reject();
    const names = wanted.split(/[\\/]/);
    if (
      names.includes('..') ||
      !VISIBLE.test(wanted) ||
      IGNORABLE.test(wanted) ||
      names.some(isDevice)
    )
      throw reject();

    // 从授权目录开始一层一层往下走，每一层都先解开链接再看还在不在里面
    let current = root;
    for (const name of names) {
      const next = path.join(current, name);
      const info = await fs.lstat(next).catch(() => undefined);
      current = info?.isSymbolicLink() ? await fs.realpath(next).catch(() => '/') : next;
      if (current !== root && !current.startsWith(root + path.sep)) throw reject();
      if (current.slice(root.length).includes(`${path.sep}.`)) throw reject();
    }
    return current;
  }
}

/** @param {{ onLost?: () => void }} [options] */
export const createFolderPolicy = (options) => new FolderPolicy(options);
