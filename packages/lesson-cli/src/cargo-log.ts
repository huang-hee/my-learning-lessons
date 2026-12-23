/** 判题程序逐条运行用例的记录：cargo-runner.ts 写，reporters/cargo.ts 读。 */

export interface CaseRun {
  id: string;
  /** stopped：用例还没跑完，进程就没了 */
  status: 'ok' | 'failed' | 'ignored' | 'stopped';
  /** 这条用例运行期间的全部输出 */
  output: string;
  /** #[ignore = "…"] 写的原因 */
  reason?: string;
  /** 判题主动结束它的原因；没有时是进程自己退出的 */
  stopped?: 'timeout' | 'memory' | 'output';
  elapsedMs?: number;
  code?: number | null;
  signal?: string | null;
}

export interface CargoRun {
  /** 判题程序里实际有的用例 */
  listed: string[];
  /** 没有轮到的不在里面 */
  cases: CaseRun[];
}

interface Segment {
  id: string;
  output: string;
  reason?: string;
  status?: 'ok' | 'failed' | 'ignored';
}

const STATUS = /(ok|FAILED|ignored[^\n]*)\r?\n$/;
const LAST_STATUS =
  /(ok|FAILED|ignored[^\n]*)\r?\n(?:\r?\nfailures:\r?\n[\s\S]*)?\r?\ntest result: [^\n]*\s*$/;

/**
 * 按 libtest 的「test 名字 ... 」切开输出。用例单线程一条一条跑，两个标记之间的都属于前一条。
 * 只认还没出现过的名字，用例自己打印的类似内容多半不会认错。
 */
export function splitLog(text: string, ids: readonly string[]): Segment[] {
  const waiting = new Set(ids);
  const starts: { id: string; at: number; from: number }[] = [];
  for (const found of text.matchAll(/test (\S+)(?: - should panic)? \.\.\. /g)) {
    if (!waiting.delete(found[1]!)) continue;
    starts.push({ id: found[1]!, at: found.index, from: found.index + found[0].length });
  }
  return starts.map(({ id, from }, index) => {
    const next = starts[index + 1]?.at;
    const body = text.slice(from, next);
    // 用例可能留下没换行的输出，状态不一定单独占一行。最后一条后面还有汇总
    const end = (next === undefined ? LAST_STATUS : STATUS).exec(body);
    if (end === null) return { id, output: body.trim() };
    const status = end[1] === 'ok' ? 'ok' : end[1] === 'FAILED' ? 'failed' : 'ignored';
    return {
      id,
      output: body.slice(0, end.index).trim(),
      status,
      ...(status === 'ignored' ? { reason: end[1]! } : {}),
    };
  });
}
