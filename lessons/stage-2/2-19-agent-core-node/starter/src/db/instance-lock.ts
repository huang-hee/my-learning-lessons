import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class InstanceLockError extends Error {}

export interface InstanceLock {
  /** 正常退出时释放；进程崩溃或被强制结束时，由操作系统释放。 */
  release(): void;
}

/** 另开实例时的示例配置：端口和数据文件都要换。 */
export const SECOND_INSTANCE_EXAMPLE = 'PORT=4021 DB_PATH=./data/agent-core-4021.db';

// SQLite 的结果码（取低 8 位，扩展结果码的低 8 位就是主结果码）
const SQLITE_BUSY = 5;
const SQLITE_READONLY = 8;
const SQLITE_NOTADB = 26;

/**
 * 独占数据文件：同一个数据文件同时只允许一个实例使用。
 * 第二个实例要是也用这个文件，启动时会把第一个实例正在执行的任务当成「上次没结束的」改成失败。
 *
 * 做法：另开一个 `<数据文件>.lock` 的 SQLite 文件，用 BEGIN EXCLUSIVE 拿住它的排他锁，一直不提交。
 * - 锁是操作系统的文件锁，随进程存亡：进程崩溃或被强制结束后立即释放，不会留下失效的锁挡住重启。
 * - 锁的是另一个文件，主库照常可读，运行时仍能用 sqlite3 命令查看数据。
 */
export function acquireInstanceLock(dbPath: string): InstanceLock {
  try {
    mkdirSync(dirname(dbPath), { recursive: true });
  } catch (error) {
    throw new InstanceLockError(
      `无法创建数据目录 ${dirname(dbPath)}：${reasonOf(error)}。请检查 DB_PATH 和目录权限。`,
      { cause: error },
    );
  }
  const lockPath = `${realPathOf(dbPath)}.lock`;

  let db: DatabaseSync;
  try {
    // 等锁最多 500 毫秒：两个实例同时启动时，彼此的加锁过程会短暂冲突，
    // 不等的话可能两个都失败退出；真被别的实例占着时，等完仍拿不到，再判为冲突
    db = new DatabaseSync(lockPath, { timeout: 500 });
  } catch (error) {
    throw new InstanceLockError(
      `无法打开锁文件 ${lockPath}：${reasonOf(error)}。请确认这个位置不是目录，锁文件和所在目录对当前用户可读写。`,
      { cause: error },
    );
  }

  try {
    // 日志放在内存里：这个文件只用来加锁，不需要在磁盘上留下 -journal 文件
    db.exec('PRAGMA journal_mode = MEMORY');
    db.exec('BEGIN EXCLUSIVE');
    // 写一次：锁文件只读时 BEGIN 也能成功，但锁并不生效，写入才会报错暴露出来
    db.exec('PRAGMA user_version = 1');
  } catch (error) {
    db.close();
    throw explain(error, dbPath, lockPath);
  }
  return {
    release() {
      db.close();
    },
  };
}

/**
 * 数据文件的真实路径。锁文件名由它得来：按传入的路径拼的话，
 * 通过符号链接指到同一个数据文件的两个实例会各锁各的。
 */
function realPathOf(dbPath: string): string {
  if (lstatSync(dbPath, { throwIfNoEntry: false }) === undefined) {
    // 第一次启动，数据文件还没创建：所在目录已经存在，只解析目录
    return join(realpathSync(dirname(dbPath)), basename(dbPath));
  }
  try {
    return realpathSync(dbPath);
  } catch (error) {
    throw new InstanceLockError(
      `DB_PATH ${dbPath} 是符号链接，但它指向的文件不存在：${reasonOf(error)}。请改成真实的文件路径。`,
      { cause: error },
    );
  }
}

/** 只有「被占用」才是实例冲突，其余错误如实说明，不让学习者朝错误的方向排查。 */
function explain(error: unknown, dbPath: string, lockPath: string): InstanceLockError {
  const code = (error as { errcode?: number }).errcode;
  const primary = code === undefined ? undefined : code & 0xff;
  if (primary === SQLITE_BUSY) {
    return new InstanceLockError(
      `数据文件 ${dbPath} 正被另一个实例使用，这个实例不能启动。\n` +
        `同时运行两个实例时，给第二个实例指定另一个端口和数据文件，如 ${SECOND_INSTANCE_EXAMPLE}。`,
      { cause: error },
    );
  }
  if (primary === SQLITE_READONLY) {
    return new InstanceLockError(
      `锁文件 ${lockPath} 是只读的，无法用它独占数据文件。请改成可写，或删除它后重新启动。`,
      { cause: error },
    );
  }
  if (primary === SQLITE_NOTADB) {
    return new InstanceLockError(
      `锁文件 ${lockPath} 已损坏（不是 SQLite 文件）。确认没有实例在运行后删除它，再重新启动。`,
      { cause: error },
    );
  }
  return new InstanceLockError(`无法给数据文件 ${dbPath} 加锁：${reasonOf(error)}。`, {
    cause: error,
  });
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
