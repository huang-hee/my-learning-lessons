// #region imports
import { randomUUID } from 'node:crypto';
import { lstat, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { PlatformError } from './platform-error.mjs';
// #endregion imports

// #region segments
/** Windows 上这些名字代表设备，不是文件：读 CON 会一直等键盘输入 */
const DEVICE_NAME = /^(CON|PRN|AUX|NUL|(COM|LPT)[0-9¹²³])(\..*)?$/;

/**
 * 不该出现在路径里的字符。反斜杠和冒号只会来自 Windows 的写法：C:\x、C:x、\\server\share、a.md:隐藏流。
 * 其余几类看不见，却能改变确认框里显示的样子：Cc 控制字符和换行，Cf 文字方向和零宽字符，Zl、Zp 换行的另外两种写法，
 * Default_Ignorable_Code_Point 是 Unicode 标明「不支持时就什么都不显示」的字符，比 Cf 多出 U+3164 这类
 */
const UNSAFE_CHARACTER = /[\\:\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;

/**
 * 有的文件系统把几种写法当成同一个名字：大小写不同、ſ 和 s、中间夹着不显示的字符。先折成一种再比
 * @param {string} name
 */
function foldName(name) {
  const visible = name.normalize('NFC').replace(/\p{Default_Ignorable_Code_Point}/gu, '');
  return visible.toLowerCase().toUpperCase();
}

/**
 * 把页面给的路径拆成一段一段的名字。约定：相对授权目录、用 / 分隔
 * @param {unknown} path
 */
function toSegments(path) {
  if (typeof path !== 'string' || UNSAFE_CHARACTER.test(path)) {
    throw new PlatformError('PATH_REJECTED');
  }
  const segments = path.split('/');
  for (const segment of segments) {
    // 空段来自开头的 / 或连着的 //。以点结尾的除了 . 和 ..，还有「a.md.」：Windows 会去掉末尾的点和空格
    if (segment === '' || /[. ]$/.test(segment) || DEVICE_NAME.test(foldName(segment))) {
      throw new PlatformError('PATH_REJECTED');
    }
  }
  return segments;
}
// #endregion segments

// #region real-path
/**
 * 解开路径上的所有符号链接。文件还不存在时，解开离它最近、已经存在的那一层
 * @param {string} path
 * @returns {Promise<string>}
 */
async function realPathOf(path) {
  try {
    return await realpath(path);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
  }
  // realpath 找不到，lstat 却找得到：这是一个指向空处的链接，写它会在链接指的地方新建文件
  const link = await lstat(path).catch(() => null);
  if (link?.isSymbolicLink()) throw new PlatformError('PATH_REJECTED');
  // 不是链接，说明刚才还没有、现在有了：另一次保存正好建出了这个目录。重新解开它，后面照常检查
  if (link) return realPathOf(path);
  return join(await realPathOf(dirname(path)), basename(path));
}
// #endregion real-path

// #region inside
/** 以点开头的名字默认都不碰。确实要用的写进来，按原样比较，例如 '.gitignore' */
const ALLOWED_DOT_NAMES = new Set(/** @type {string[]} */ ([]));

/** @param {string} name */
function isHidden(name) {
  return foldName(name).startsWith('.') && !ALLOWED_DOT_NAMES.has(name);
}

/**
 * 两个参数都是真实路径，不再含有链接和 ..
 * @param {string} root
 * @param {string} target
 */
function assertAllowed(root, target) {
  const inside = relative(root, target);
  // 走出去的路径第一段是 ..，也以点开头
  if (inside === '' || isAbsolute(inside) || inside.split(sep).some(isHidden)) {
    throw new PlatformError('PATH_REJECTED');
  }
}
// #endregion inside

// #region identity
/**
 * 目录在磁盘上的身份：改名之后不变，在原处新建一个同名目录则会变
 * @param {string} directory
 */
async function identityOf(directory) {
  const { dev, ino } = await stat(directory, { bigint: true });
  return `${dev}:${ino}`;
}
// #endregion identity

// #region policy
/** @param {{ onLost?: () => void }} [options] onLost：授权的目录不在原处了，授权已自动撤销 */
export function createFolderPolicy({ onLost = () => {} } = {}) {
  /** @type {Map<unknown, { root: string, identity: string }>} 编号 → 授权目录的真实路径和身份 */
  const grants = new Map();

  return {
    /** @param {string} directory 用户在系统选择框里选中的目录 */
    async grant(directory) {
      const root = await realpath(directory);
      const folderId = randomUUID();
      grants.set(folderId, { root, identity: await identityOf(root) });
      return { folderId, name: basename(root) };
    },
    /** @param {unknown} folderId */
    revoke(folderId) {
      grants.delete(folderId);
    },
    revokeAll() {
      grants.clear();
    },
    /**
     * 编号和相对路径 → 可以交给 fs 的真实路径。不允许时抛出 PlatformError
     * @param {unknown} folderId
     * @param {unknown} path
     */
    async locate(folderId, path) {
      const grant = grants.get(folderId);
      if (!grant) throw new PlatformError('FOLDER_NOT_GRANTED');
      // 目录被改名、删除或换成了别的目录：当作已经撤销
      if ((await identityOf(grant.root).catch(() => null)) !== grant.identity) {
        if (grants.delete(folderId)) onLost();
        throw new PlatformError('FOLDER_NOT_GRANTED');
      }
      const target = await realPathOf(join(grant.root, ...toSegments(path)));
      assertAllowed(grant.root, target);
      return target;
    },
  };
}
// #endregion policy
