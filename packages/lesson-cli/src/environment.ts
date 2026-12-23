/**
 * 认出「电脑的问题」：文件打不开、磁盘满、端口被占、内存不够。
 * 这时测试没有跑到，说不出学习者的代码对不对，不能算没满足要求。
 */

interface Problem {
  pattern: RegExp;
  note: string;
  /** 只有整台电脑出问题才会出现。没有它的，也可能是练习代码造成的，如自己打开的文件没有关 */
  systemWide?: true;
  /** 判题已经查明是练习代码的问题 */
  unless?: RegExp;
}

const PORT_TAKEN = '要用的端口被别的程序占着';
/** 服务说端口被占用、判题给它的端口却空闲：端口写死在练习代码里，见 lesson-kit 的 wrongPortNote */
const WRONG_PORT = /PORT 指定的端口 \d+ 是空闲的/;

/** 端口的问题多半是偶然的，再判一次会换一个端口 */
export function isPortProblem(reason: string): boolean {
  return reason.startsWith(PORT_TAKEN);
}

const PROBLEMS: readonly Problem[] = [
  {
    pattern: /\bENFILE\b|too many open files in system/i,
    note: '整台电脑同时打开的文件数到了系统上限。退出占用文件多的程序（编辑器的语言服务、大量终端）或重启电脑，再判一次',
    systemWide: true,
  },
  {
    pattern: /\bENOSPC\b|no space left on device|not enough space on the disk|disk quota exceeded/i,
    note: '磁盘满了，编译结果和临时文件写不进去。腾出几 GB 空间，再判一次',
    systemWide: true,
  },
  {
    pattern:
      /insufficient memory for the Java Runtime Environment to continue|Could not reserve enough space|cannot allocate memory|\bENOMEM\b/i,
    note: '电脑的空闲内存不够，进程没能启动。关掉占内存的程序，再判一次',
    systemWide: true,
  },
  {
    pattern: /\bEMFILE\b|too many open files/i,
    note: '同时打开的文件数到了上限。退出占用文件多的程序，或在终端运行 ulimit -n 4096 之后再判一次',
  },
  {
    pattern: /\bEADDRINUSE\b|address already in use|port \d+ was already in use/i,
    unless: WRONG_PORT,
    note: `${PORT_TAKEN}。停掉占用它的程序，再判一次；端口写死在代码里时，改回从配置或环境变量读`,
  },
];

/** 系统结束进程用的信号。练习代码申请内存停不下来时也会这样，所以两种可能都要写 */
const KILLED = /\bSIGKILL\b|Process Exit Code: 137\b|^Killed(?:: 9)?$/im;
export const KILLED_NOTE =
  '测试进程被系统强制结束了，多半是内存用完了：先关掉占内存的程序再判一次；每次都这样，就检查代码里有没有停不下来的循环在申请内存';

/** lesson-kit-py 停不下超限的代码、结束判题进程之前写下的那一行，见 lesson_kit/_memory.py */
export function stoppedForMemory(output: string): string | undefined {
  const line = /^判题进程用的内存太多，已强制结束.*$/m.exec(output)?.[0];
  return line === undefined
    ? undefined
    : `${line}\n检查那里有没有一次申请很大的内存（如 [0] * 10**10），或者停不下来的追加`;
}

export function killedBySystem(output: string): boolean {
  return KILLED.test(output);
}

/**
 * 输出里有环境问题的原文时，返回说明和那一行原文；没有时返回 undefined。
 * systemWide 只认整台电脑的问题：用例已经跑到了，端口被占、文件打开太多可能是练习代码自己造成的。
 */
export function environmentProblem(
  text: string,
  { systemWide = false }: { systemWide?: boolean } = {},
): string | undefined {
  for (const { pattern, note, systemWide: always, unless } of PROBLEMS) {
    if (systemWide && always !== true) continue;
    if (unless?.test(text) === true) continue;
    const found = pattern.exec(text);
    if (found === null) continue;
    const start = text.lastIndexOf('\n', found.index) + 1;
    const end = text.indexOf('\n', found.index);
    const line = text.slice(start, end === -1 ? undefined : end).trim();
    return `${note}。\n原文：${line.length > 300 ? `${line.slice(0, 300)}……` : line}`;
  }
  return undefined;
}
