import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { CaseRun } from '../cargo-log.ts';
import { KILLED_NOTE } from '../environment.ts';
import { describeLabelledFailure } from './labelled-failure.ts';
import type { CaseResult } from './types.ts';

/** 把一条没通过的 Rust 用例写成给学习者看的说明。panic 的位置和原文都从输出里取，判题代码不用自己记。 */

type Details = Pick<CaseResult, 'message' | 'expected' | 'actual'>;

interface Panic {
  /** 练习代码里的位置，如 src/lib.rs:12:5；和练习代码无关时没有 */
  place: string | undefined;
  /** panic! 自己报告的位置 */
  at: string;
  reason: string;
}

/** 标准库 panic 的原文 → 中文说明 */
const HINTS: readonly (readonly [RegExp, string])[] = [
  [/^index out of bounds/, '下标越界：取之前先判断长度，或者用 get'],
  [/out of range for slice|^slice index starts at/, '切片的范围越界：先判断长度，或者用 get(范围)'],
  [
    /is not a char boundary/,
    '按字节切字符串，切到了一个字的中间：用 chars、char_indices 或 find 给出的位置',
  ],
  [/^called `Option::unwrap\(\)` on a `None` value/, '对 None 调用了 unwrap'],
  [/^called `Result::unwrap\(\)` on an `Err` value/, '对 Err 调用了 unwrap'],
  [/^attempt to (?:divide by zero|calculate the remainder with a divisor of zero)/, '除数是 0'],
  [
    /^attempt to .+ with overflow/,
    '整数溢出：结果超出了这个类型的范围，用 checked_ 或 saturating_ 开头的方法',
  ],
  [
    /already (?:mutably )?borrowed/,
    'RefCell 的借用冲突：上一次 borrow 或 borrow_mut 的结果还没有丢弃',
  ],
  [/^not yet implemented|^not implemented/, '还没有写完：todo! 或 unimplemented! 还在'],
  [
    /^Cannot (?:start a runtime from within a runtime|block the current thread)/,
    '在异步代码里又阻塞着等异步任务：直接用 .await',
  ],
  [/^there is no reactor running/, '不在 Tokio 运行时里就用了定时器或网络'],
];

const HEADER = /^thread .* panicked at ([^\n]+):\r?\n/gm;

/** 判题的说明里可能引用了练习程序自己的 panic，那不是又一次 panic：它后面的调用栈里没有判题代码 */
function readPanics(output: string, own: (path: string) => string | undefined): Panic[] {
  const headers = [...output.matchAll(HEADER)];
  const panics: Panic[] = [];
  let position = 0;
  headers.forEach((header, index) => {
    if (header.index < position) return;
    const inTests = /^tests[\\/]/.test(header[1]!);
    const start = header.index + header[0].length;
    // 说明里引用的 panic 也带调用栈，跳过它们，一直找到调用栈经过判题代码的那一处
    const nextReal = inTests
      ? headers.slice(index + 1).find((next) => /^tests[\\/]/.test(next[1]!))
      : headers[index + 1];
    const text = output.slice(start, nextReal?.index);
    const parts = text.split(/^stack backtrace:\r?\n/m);
    let reason = parts[0]!;
    let stack = parts[1] ?? '';
    for (
      let next = 1;
      inTests && next < parts.length && !/at \.[\\/]tests[\\/]/.test(stack);
      next += 1
    ) {
      if (parts[next + 1] === undefined) break;
      reason += `stack backtrace:\n${parts[next]!}`;
      stack = parts[next + 1]!;
    }
    position = start + reason.length;
    const frame = [...stack.matchAll(/^ +at (\.[\\/][^\n]+?:\d+:\d+)\r?$/gm)].map(([, path]) =>
      path!.slice(2),
    )[0];
    panics.push({
      place: own(header[1]!) ?? (frame === undefined || inTests ? undefined : own(frame)),
      at: header[1]!,
      reason: reason
        .split(/^note: (?:run|Some details|Some frames)|^thread caused non-unwinding panic/m)[0]!
        .trim(),
    });
  });
  return panics;
}

function seconds(ms: number): string {
  return `${Math.max(1, Math.round(ms / 1000))} 秒`;
}

/** 用例没跑完进程就没了的原因 */
function describeStop(run: CaseRun, crash: string | undefined): Details | 'killed' {
  const { output, stopped, signal, code } = run;
  const expected = '用例正常运行结束';
  const tail = output.split(/\r?\n/).filter((line) => line.trim() !== '');
  const last = tail.slice(-3).join('\n');
  if (stopped === 'timeout') {
    return {
      message: [
        `这条要求运行了 ${seconds(run.elapsedMs ?? 0)}还没结束，已强制结束：可能有死循环、死锁，或者在等一个不会来的结果`,
        '异步代码里两个 await 之间有阻塞调用（std::thread::sleep、JoinHandle::join、标准库的锁）时，线程被占住，限时也不起作用',
      ].join('\n'),
      expected,
      actual: crash ?? '没有结束',
    };
  }
  if (stopped === 'memory') {
    return {
      message: '这条要求用的内存太多，已强制结束：可能在循环里不停地追加数据，或者一次申请得太大',
      expected: '内存用量不超过 2 GB',
      actual: crash ?? '超过了 2 GB',
    };
  }
  if (stopped === 'output') {
    return {
      message: '这条要求的输出停不下来，已强制结束：多半是循环没有停下来的条件',
      expected,
      actual: last.slice(0, 300),
    };
  }
  if (/has overflowed its stack/.test(output)) {
    return {
      message: '栈用完了：递归没有停下来，或者在栈上放了太大的数组。检查递归有没有停下来的条件',
      expected,
      actual: 'stack overflow',
    };
  }
  if (/panic in a function that cannot unwind/.test(output)) {
    return {
      message:
        'panic 传到了 extern "C" 函数的边界，整个进程被中止。C 和其他语言接不住 panic，要在边界以内用 catch_unwind 接住，换成错误码返回',
      expected: 'panic 不越过边界',
      actual: crash ?? last,
    };
  }
  if (/panic in a destructor during cleanup|panicked while processing panic/.test(output)) {
    return {
      message: '正在处理一次 panic 时又 panic 了一次，进程被中止：drop 里不要 panic',
      expected,
      actual: crash ?? last,
    };
  }
  if (/^memory allocation of \d+ bytes failed/m.test(output)) {
    return {
      message: '一次申请的内存太大，系统给不了：看看长度是怎么算出来的',
      expected,
      actual: last,
    };
  }
  if (signal === 'SIGKILL') return 'killed';
  if (signal !== null && signal !== undefined) {
    return {
      message: `进程崩溃了（${signal}）：多半是 unsafe 代码用了已经释放的内存、重复释放，或者指针不对`,
      expected,
      actual: crash ?? (last === '' ? '没有留下说明' : last),
    };
  }
  return {
    message: `代码结束了整个进程（退出码 ${String(code)}），多半调用了 std::process::exit。把错误返回给调用方，由 main 决定怎样退出`,
    expected,
    actual: crash ?? (last === '' ? '没有留下说明' : last),
  };
}

/** 判题代码等到超时的几种写法：tokio 的 Elapsed、标准库通道的 Timeout、reqwest 和 std::io 的超时 */
const TIMED_OUT =
  /Elapsed\(\(\)\)|deadline has elapsed|RecvTimeoutError|(?:: |value: )Timeout\b|kind: TimedOut|operation timed out|TimedOut/;

/** 判题在等练习的代码，等到了超时。用 .expect("服务返回响应头") 写明在等什么，说明里就有它 */
function describeWait(reason: string): Details | undefined {
  if (!TIMED_OUT.test(reason)) return undefined;
  const what = /^(?!called `)([^\n]+?): (?=\S)/.exec(reason)?.[1];
  return {
    message: `判题等到超时也没有等到${what ?? '你的代码给出结果'}：代码可能卡住了，或者要等全部做完才返回`,
    expected: '在限时内等到',
    actual: `一直没有等到（${reason.split('\n')[0]!}）`,
  };
}

export function describeCase(
  name: string,
  run: CaseRun,
  paths: { stage: string; prefix: string },
): CaseResult {
  /** 练习代码里的位置，换成从仓库根目录能打开的写法 */
  const own = (place: string): string | undefined => {
    const found = /^(.*?)(:\d+:\d+)$/.exec(place);
    if (found === null) return undefined;
    const file = relative(paths.stage, resolve(paths.stage, found[1]!));
    if (isAbsolute(file) || file.startsWith('..') || file.split(sep)[0] === 'tests')
      return undefined;
    return `${file.split(sep).join('/')}${found[2]!}`;
  };
  const { output } = run;
  const panics = readPanics(output, own);
  const mine = panics.find(({ place }) => place !== undefined);
  const crash =
    mine === undefined ? undefined : `${paths.prefix}${mine.place!}\n${mine.reason}`.trim();
  const base = { name, passed: false, ...(output === '' ? {} : { stack: output }) };

  if (run.status === 'stopped') {
    const details = describeStop(run, crash);
    if (details === 'killed') return { ...base, skipped: true, message: KILLED_NOTE };
    return { ...base, ...details };
  }
  const labelled = panics
    .map(({ reason }) => describeLabelledFailure(reason))
    .findLast((parts) => parts !== undefined);
  if (labelled !== undefined) {
    // 判题自己记过位置的课不再重复
    const text = `${labelled.message}\n${labelled.actual}`;
    const told = mine === undefined || text.includes(mine.place!) || text.includes(mine.reason);
    return {
      ...base,
      ...labelled,
      ...(told ? {} : { actual: `${labelled.actual}\n运行中练习代码 panic 过：\n${crash!}` }),
    };
  }
  if (mine !== undefined) {
    const hint = HINTS.find(([pattern]) => pattern.test(mine.reason))?.[1];
    return {
      ...base,
      message: `代码运行时 panic 了${hint === undefined ? '' : `：${hint}`}`,
      expected: '正常运行结束，不 panic',
      actual: crash!,
    };
  }
  const [first] = panics;
  const waited = first === undefined ? undefined : describeWait(first.reason);
  if (waited !== undefined) return { ...base, ...waited };
  return {
    ...base,
    message: '运行这条要求时发生错误，请检查最先出错的位置。',
    expected: name,
    actual: first === undefined ? '测试没有正常完成' : `${first.at}\n${first.reason}`,
  };
}
