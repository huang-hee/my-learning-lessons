import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * 系统临时目录里的工作目录。正常用完由调用方删；进程被信号终止时在退出前一起删；
 * 被强行终止（SIGKILL）来不及删的，由下一次运行清理。
 */

type Prefix = 'lesson-report-' | 'lesson-note-' | 'lesson-demo-' | 'mll-variant-';

/** mkdtemp 在前缀后面接 6 个字母或数字 */
const NAME = /^(?:lesson-report|lesson-demo|mll-variant)-[A-Za-z0-9]{6}$/;
const OWNER_FILE = 'owner.json';
const TOOL = 'my-learning-lessons';
/** 没有登记文件的目录看不出还有没有人在用：判题最多几分钟，一天没动过就是残留 */
const UNCLAIMED_MS = 24 * 3600_000;

const active = new Set<string>();
let prepared = false;

/** Linux 的进程号空间：几个容器共用一个临时目录时，别的容器里的进程号对不上，不处理 */
export function pidNamespace(): string {
  try {
    return process.platform === 'linux' ? readlinkSync('/proc/self/ns/pid') : '';
  } catch {
    return '';
  }
}

export function claimTempDir(prefix: Prefix): string {
  if (!prepared) {
    prepared = true;
    removeStaleTempDirs(tmpdir());
    process.once('exit', () => active.forEach(remove));
  }
  // macOS 的临时目录是符号链接，测试工具按真实路径比较，先换成真实路径
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  active.add(dir);
  const owner = { tool: TOOL, pid: process.pid, namespace: pidNamespace() };
  writeFileSync(join(dir, OWNER_FILE), JSON.stringify(owner));
  return dir;
}

export function releaseTempDir(dir: string): void {
  remove(dir);
  active.delete(dir);
}

function remove(dir: string): void {
  try {
    // Windows 上文件句柄可能稍晚才释放
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // 删不掉不影响判题结果，留给下一次清理
  }
}

/** 删掉以前留下的。只认自己起的名字，并且登记的进程已经不在 */
export function removeStaleTempDirs(root: string): void {
  let names: string[];
  try {
    names = readdirSync(root).filter((name) => NAME.test(name));
  } catch {
    return;
  }
  for (const name of names) {
    const dir = join(root, name);
    if (isStale(dir)) remove(dir);
  }
}

function isStale(dir: string): boolean {
  let text: string;
  try {
    const stat = statSync(dir);
    if (!stat.isDirectory() || (process.getuid !== undefined && stat.uid !== process.getuid())) {
      return false;
    }
    try {
      text = readFileSync(join(dir, OWNER_FILE), 'utf8');
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      return missing && Date.now() - stat.mtimeMs > UNCLAIMED_MS;
    }
    const owner = JSON.parse(text) as { tool?: unknown; pid?: unknown; namespace?: unknown };
    return (
      owner.tool === TOOL &&
      owner.namespace === pidNamespace() &&
      typeof owner.pid === 'number' &&
      isGone(owner.pid)
    );
  } catch {
    return false;
  }
}

function isGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}
