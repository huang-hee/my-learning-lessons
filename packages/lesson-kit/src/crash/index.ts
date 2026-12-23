import { setTimeout as sleep } from 'node:timers/promises';

export interface ExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface CrashWatchOptions {
  /** 说明里怎么称呼被测的程序，如「服务」「网关」 */
  what: string;
  exited: Promise<ExitInfo>;
  /** 标准错误和全部输出；标准错误为空时用全部输出 */
  stderr: () => string;
  output: () => string;
  /** 正在判的要求，进程退出的那一刻调用 */
  current: () => string | undefined;
}

interface Crash {
  info: ExitInfo;
  during: string | undefined;
  told: boolean;
}

/**
 * 盯着判题启动的一个进程。它在判题中途自己退出时，请求只会得到 fetch failed，
 * 这里把原因说清楚：退出码、退出时正在判哪一条、最后的输出。
 *
 * 判题自己要结束它之前先调用 expectExit，那样的退出不算。
 */
export class CrashWatch {
  readonly #options: CrashWatchOptions;
  #expected = false;
  #crash: Crash | undefined;

  constructor(options: CrashWatchOptions) {
    this.#options = options;
    void options.exited.then((info) => {
      if (!this.#expected) this.#crash = { info, during: options.current(), told: false };
    });
  }

  expectExit(): void {
    this.#expected = true;
  }

  /**
   * 请求失败时调用：确实是进程退出了就抛出说明，不是时正常返回。
   * 连接断开比进程的退出通知早一点，所以最多等 graceMs。
   */
  async throwIfExited(graceMs = 1000): Promise<void> {
    if (this.#expected) return;
    if (this.#crash === undefined) await Promise.race([this.#options.exited, sleep(graceMs)]);
    this.check();
  }

  /** 已经退出时抛出说明。第一条写明原因，后面的只说没有判，内容都一样，判题结果里会合成一条 */
  check(): void {
    if (this.#crash === undefined) return;
    const { what, current } = this.#options;
    const { info, during, told } = this.#crash;
    if (told && current() !== during) {
      throw new Error(
        `你的${what}在判题过程中退出了，这条没有判：先看写着「退出时正在判」的那一条，解决它为什么退出\n` +
          `期望：${what}一直运行到判题结束\n实际：已经退出`,
      );
    }
    this.#crash.told = true;
    const tail = lastErrors(this.#options.stderr()) || lastErrors(this.#options.output());
    throw new Error(
      [
        `你的${what}在判题过程中退出了（${describeExit(info)}）`,
        ...(during === undefined ? [] : [`退出时正在判：${during}`]),
        ...(tail === '' ? ['退出前没有输出'] : ['退出前最后的输出：', tail]),
        `期望：${what}一直运行到判题结束`,
        `实际：中途退出，${describeExit(info)}`,
      ].join('\n'),
    );
  }
}

export function describeExit({ code, signal }: ExitInfo): string {
  if (signal !== null) return `被信号 ${signal} 结束`;
  return code === null ? '没有退出码' : `退出码 ${code}`;
}

const MAX_LINES = 8;
const MAX_LINE_LENGTH = 200;
const HEADLINE = /error|exception|panic|fatal|overflow|abort|out of memory|错误|异常/i;
/** Node 自己和依赖里的调用栈、机器码的调用栈，看不出是哪里的问题 */
const FOREIGN_FRAME = /^\s*at .*(?:node:|node_modules)|^\s*\d+: 0x[\da-f]+/;

/** 输出的最后一段。异常的说明在调用栈前面，栈很长时从说明那一行开始留 */
export function lastErrors(output: string): string {
  const lines = output
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line !== '' && !FOREIGN_FRAME.test(line));
  const headline = lines.findLastIndex((line) => HEADLINE.test(line) && !/^\s*at /.test(line));
  const from = lines.length - MAX_LINES;
  const start = Math.max(headline === -1 ? from : Math.min(headline, from), 0);
  return lines
    .slice(start, start + MAX_LINES)
    .map((line) => (line.length > MAX_LINE_LENGTH ? `${line.slice(0, MAX_LINE_LENGTH)}……` : line))
    .map((line) => `  ${line}`)
    .join('\n');
}
