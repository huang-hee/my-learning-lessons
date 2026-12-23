// #region imports
import { randomUUID } from 'node:crypto';
import { constants, mkdir, open, readdir, rename, rm, rmdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { PlatformError } from './platform-error.mjs';
// #endregion imports

/** 一次读写的上限。整份内容要在主进程和页面里各放一份 */
export const MAX_BYTES = 1024 * 1024;

/**
 * @param {{ locate(folderId: unknown, path: unknown): Promise<string> }} policy
 * @param {(file: string) => Promise<boolean>} confirmWrite 拿完整路径去问用户，同意时得到 true
 */
export function createFiles(policy, confirmWrite) {
  return {
    // #region read
    /**
     * @param {string} folderId
     * @param {string} path
     */
    async readText(folderId, path) {
      const file = await policy.locate(folderId, path);
      const before = await stat(file);
      if (!before.isFile()) throw new PlatformError('NOT_A_FILE');
      if (before.size > MAX_BYTES) throw new PlatformError('TOO_LARGE');

      const handle = await openUnchanged(file, () => policy.locate(folderId, path));
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(await handle.readFile());
      } catch (error) {
        throw error instanceof TypeError ? new PlatformError('NOT_TEXT') : error;
      } finally {
        await handle.close();
      }
    },
    // #endregion read
    // #region write
    /**
     * @param {string} folderId
     * @param {string} path
     * @param {string} text
     */
    async writeText(folderId, path, text) {
      if (Buffer.byteLength(text) > MAX_BYTES) throw new PlatformError('TOO_LARGE');
      const file = await policy.locate(folderId, path);
      if (!(await confirmWrite(file))) throw new PlatformError('WRITE_DENIED');
      // 用户看对话框的这段时间里，授权可能已经撤销，路径也可能指向了别处
      if ((await policy.locate(folderId, path)) !== file) throw new PlatformError('PATH_REJECTED');

      const existing = await stat(file).catch(() => null);
      if (existing && (existing.mode & 0o200) === 0) throw new PlatformError('READ_ONLY');
      const created = await mkdir(dirname(file), { recursive: true });
      await replaceFile(file, text, existing?.mode, () => policy.locate(folderId, path));
      // 原来就有的文件，locate 给出的已经是磁盘上的写法
      if (!existing) await assertNamesKept(file, created ?? file);
    },
    // #endregion write
  };
}

// #region display
/** 确认框里最多显示这么多个字，再长会把按钮顶出屏幕 */
const MAX_SHOWN = 200;

/**
 * 确认框里显示的路径。太长时省略中间，开头和文件名的结尾（扩展名）总能看到
 * @param {string} file
 */
export function displayPath(file) {
  // 用户选的目录、链接指到的目录，名字没有经过 toSegments，也可能带着看不见的字符
  const invisible = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
  const visible = file.replace(invisible, (character) => {
    return `[U+${character.codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0')}]`;
  });
  const characters = Array.from(visible);
  if (characters.length <= MAX_SHOWN) return visible;
  const omitted = characters.length - 170;
  const head = characters.slice(0, 60).join('');
  return `${head} …（省略 ${omitted} 个字）… ${characters.slice(-110).join('')}`;
}
// #endregion display

// #region open
const BIG = /** @type {const} */ ({ bigint: true });

/**
 * 设备号和 inode 都相同，才是磁盘上的同一个文件
 * @param {{ dev: bigint, ino: bigint }} left
 * @param {{ dev: bigint, ino: bigint }} right
 */
const isSameFile = (left, right) => left.dev === right.dev && left.ino === right.ino;

/**
 * 检查完路径到真正打开之间，文件可能被换掉。打开之后再核对一遍，对不上就不读
 * @param {string} file
 * @param {() => Promise<string>} locateAgain
 */
async function openUnchanged(file, locateAgain) {
  // O_NOFOLLOW：最后一段是链接就打不开。Windows 没有这个标志
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat(BIG);
    const current = await stat(await locateAgain(), BIG);
    // 链接数大于 1 说明这份数据还有别的名字，那个名字可能在授权目录外面
    if (!isSameFile(opened, current) || opened.nlink > 1n) {
      throw new PlatformError('PATH_REJECTED');
    }
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}
// #endregion open

// #region replace
/**
 * @param {string} file
 * @param {string} text
 * @param {number | undefined} mode 原文件的权限，新建的文件没有
 * @param {() => Promise<string>} locateAgain
 */
async function replaceFile(file, text, mode, locateAgain) {
  const temporary = join(dirname(file), `.${randomUUID()}.tmp`);
  try {
    // wx：文件已存在就失败，不会写进别人放好的链接里
    const handle = await open(temporary, 'wx');
    try {
      // 打开之前，中间的目录可能被换成了通到外面的链接。核对临时文件确实落在检查过的目录里，再写内容
      const inPlace = (await locateAgain()) === file;
      if (!inPlace || !isSameFile(await handle.stat(BIG), await stat(temporary, BIG))) {
        throw new PlatformError('PATH_REJECTED');
      }
      await handle.writeFile(text);
      if (mode !== undefined) await handle.chmod(mode & 0o777);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
// #endregion replace

// #region names
/**
 * 新建之后回读目录。有的文件系统会换一种写法落盘，那就不是检查过的那个名字了
 * @param {string} file
 * @param {string} top 这次新建的最上面一层
 */
async function assertNamesKept(file, top) {
  const created = [file];
  while (created.at(-1) !== top) created.push(dirname(/** @type {string} */ (created.at(-1))));
  for (const path of created) {
    if ((await readdir(dirname(path))).includes(basename(path))) continue;
    await rm(file, { force: true });
    // rmdir 只删空目录，别的程序刚放进来的东西不会受影响
    for (const directory of created.slice(1)) await rmdir(directory).catch(() => {});
    throw new PlatformError('PATH_REJECTED');
  }
}
// #endregion names
