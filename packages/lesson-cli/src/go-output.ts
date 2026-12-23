import { z } from 'zod';
import { KILLED_NOTE } from './environment.ts';
import { bare, describeCompileFailure, findDeclaration, type GoSource } from './go-compile.ts';
import {
  ADD_BEFORE_GO,
  CHANNEL_CLOSING,
  describeRace,
  findLateAdds,
  type Explained,
} from './go-race.ts';
import {
  isGradeFrame,
  isLearnerFrame,
  locate,
  parseFrames,
  place,
  shortCall,
  type Frame,
} from './go-stack.ts';
import { describeLabelledFailure } from './reporters/labelled-failure.ts';
import { JudgeEnvironmentError, type CaseResult } from './reporters/types.ts';
import { splitUnsupported } from './reporters/unsupported.ts';

/** 读懂测试程序的输出，写成给学习者看的说明。编译错误在 go-compile.ts，运行命令的部分在 go.ts。 */

const TEST_NAME = /^Test(?:[^a-z].*)?$/;
const Mapping = z.record(z.string(), z.string().trim().min(1));
const List = z.array(
  z.object({
    goName: z.string().optional(),
    name: z.string(),
    description: z.string().optional(),
    title: z.string().optional(),
  }),
);

/** 判题用例清单：Go 测试函数名 → 课文里的要求，按书写顺序判题和显示。 */
export function parseGoCases(json: string): Map<string, string> {
  const problem = (reason: string) =>
    new JudgeEnvironmentError(`tests/cases.json 有问题：${reason}`);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw problem('不是合法的 JSON');
  }
  const mapping = Mapping.safeParse(value);
  const list = List.safeParse(value);
  const entries: [string, string | undefined][] = mapping.success
    ? Object.entries(mapping.data)
    : list.success
      ? list.data.map((item) => [item.goName ?? item.name, item.description ?? item.title])
      : [];
  if (entries.length === 0) throw problem('应为「测试函数名 → 要求」的映射，至少一条');
  for (const [test, requirement] of entries) {
    if (!TEST_NAME.test(test)) throw problem(`「${test}」不是 Go 测试函数名`);
    if (requirement === undefined) throw problem(`${test} 没有写要求`);
  }
  const cases = new Map(entries as [string, string][]);
  if (cases.size !== entries.length || new Set(cases.values()).size !== entries.length) {
    throw problem('测试函数名和要求都不能重复');
  }
  return cases;
}

interface Panic {
  pattern: RegExp;
  note: string;
  /** 比「正常运行结束」更具体的目标 */
  expected?: string;
  /** 原因就是它本身，不是数据竞争带来的后果：同时有竞态报告时先说它 */
  decisive?: true;
}

const PANICS: readonly Panic[] = [
  {
    pattern: /index out of range|slice bounds out of range/,
    note: '下标超出了切片、数组或字符串的长度',
  },
  {
    pattern: /invalid memory address or nil pointer dereference/,
    note: '用到了 nil 指针：变量或字段还没有赋值就用了，如构造函数忘了把参数存进字段。判断过 != nil 还是这样，多半是接口里装着空指针：函数返回了具体类型的 nil 指针，接口就不等于 nil',
  },
  {
    pattern: /assignment to entry in nil map/,
    note: 'map 还是 nil 就往里写：先用 make 创建',
    decisive: true,
  },
  { pattern: /integer divide by zero/, note: '除数是 0' },
  {
    pattern: /interface conversion/,
    note: '类型断言失败：接口里实际装的不是这个类型，用「v, ok := x.(T)」的写法先判断',
  },
  {
    pattern: /send on closed channel/,
    note: '往已经关闭的 channel 里发送：还有人在发，channel 就被关闭了',
    expected: CHANNEL_CLOSING,
    decisive: true,
  },
  {
    pattern: /close of closed channel/,
    note: '同一个 channel 关闭了两次',
    expected: CHANNEL_CLOSING,
    decisive: true,
  },
  {
    pattern: /close of nil channel/,
    note: '关闭了 nil channel：先用 make 创建',
    decisive: true,
  },
  {
    pattern: /negative WaitGroup counter/,
    note: 'WaitGroup 的 Done 比 Add 多：每启动一个 goroutine 调用一次 wg.Add(1)，它结束时调用一次 wg.Done()',
    expected: ADD_BEFORE_GO,
    decisive: true,
  },
  {
    pattern: /WaitGroup is reused|WaitGroup misuse/,
    note: 'WaitGroup 用错了：wg.Wait 还没有返回，又调用了 wg.Add',
    expected: ADD_BEFORE_GO,
    decisive: true,
  },
  { pattern: /unlock of unlocked/, note: '解锁了没有加锁的锁', decisive: true },
  { pattern: /concurrent map/, note: '多个 goroutine 同时读写同一个 map，要加锁' },
  {
    pattern: /stack overflow|stack exceeds/,
    note: '递归太深，调用栈溢出：检查递归有没有停下来的条件',
  },
  {
    pattern: /makeslice: (?:len|cap) out of range/,
    note: 'make 切片时给的长度或容量是负数或太大',
  },
  {
    pattern: /all goroutines are asleep/,
    note: '死锁：所有 goroutine 都在等待，没有一个能继续。看看是不是发送没有人收、接收没有人发，或者 wg.Wait 少等到了 Done',
    decisive: true,
  },
  { pattern: /out of memory/, note: '内存用完了' },
];

const EXIT_ZERO = /^panic: unexpected call to os\.Exit\(0\) during test/m;
const CONCURRENT_MAP = /^fatal error: concurrent map/m;

/** 出错的 goroutine 的调用栈，从里到外 */
function crashedStack(output: string): string {
  const start = output.search(/^goroutine \d+ .*\[.*running/m);
  return start === -1 ? '' : output.slice(start).split('\n\n', 1)[0]!;
}

/** 只留练习模块里的，判题测试除外；函数名不带包路径 */
function learnerFrames(output: string, source: GoSource): Frame[] {
  return parseFrames(crashedStack(output))
    .filter((frame) => isLearnerFrame(frame, source))
    .map((frame) => ({ ...frame, call: shortCall(frame.call) }));
}

/** 函数里的匿名函数，如 Merge.func1、dispatch.gowrap2 */
const CLOSURE = /(?:\.func\d+|\.\d+|\.gowrap\d+)+$/;
const RUNTIME_CALL = /^(?:internal\/)?runtime[./]/;

/**
 * 判题传进练习的函数故意 panic，看练习有没有接住：panic 就发生在判题代码里，外面一层是练习代码。
 * 不说明的话，学习者会去找是谁 panic 了。
 */
function describeUncaught(reason: string, output: string, source: GoSource): Explained | undefined {
  if (reason.startsWith('runtime error')) return undefined;
  const stack = crashedStack(output);
  const [stackOnly, created] = stack.split(/^created by /m);
  // recover 之后再次 panic 时有好几层 panic，最后一个才是最早发生的
  const frames = parseFrames(stackOnly!);
  // 往 nil map 里写时，panic 和判题代码之间还隔着运行时的函数
  const [raised, ...callers] = frames
    .slice(frames.findLastIndex(({ call }) => call === 'panic') + 1)
    .filter(({ call }) => !RUNTIME_CALL.test(call));
  if (raised === undefined || !isGradeFrame(raised)) return undefined;
  const own = callers.filter((frame) => isLearnerFrame(frame, source));
  const creator = /^(\S+)/.exec(created ?? '')?.[1];
  // 在新的 goroutine 里运行时，练习的函数只出现在 created by 里
  const named = own.findLast(({ call }) => !CLOSURE.test(call));
  const entry =
    (named ?? own.at(-1))?.call ?? (creator?.startsWith(source.module) ? creator : undefined);
  if (entry === undefined) return undefined;
  const name = shortCall(entry).replace(CLOSURE, '');
  const where = own[0] === undefined ? undefined : place(own[0], source);
  return {
    message: `判题故意让传进去的函数 panic，${name} 没有接住`,
    expected: `${name} 用 recover 接住 panic。接得住有三个条件：recover 写在 defer 的函数里；由 defer 的那个函数直接调用，不能再隔一层；和 panic 在同一个 goroutine 里`,
    actual: `${where === undefined ? '' : `${where}调用的函数 `}panic 了，一直传到了外面：${reason}`,
  };
}

function describePanic(
  kind: string,
  reason: string,
  output: string,
  source: GoSource,
): Explained & { decisive: boolean } {
  const uncaught = kind === 'panic' ? describeUncaught(reason, output, source) : undefined;
  if (uncaught !== undefined) return { ...uncaught, decisive: true };

  const known = PANICS.find(({ pattern }) => pattern.test(reason));
  const { note, where } = explainPanic(reason, output, source, known?.note);
  const detail = note === undefined ? '' : `：${note}`;
  return {
    message:
      kind === 'panic'
        ? `代码运行时 panic 了${detail}`
        : `程序被 Go 运行时直接终止了（fatal error，它不是 panic，recover 接不住）${detail}`,
    expected: known?.expected ?? (kind === 'panic' ? '正常运行结束，不 panic' : '正常运行结束'),
    actual: [
      `${where === undefined ? '' : `${where}：`}${kind}: ${reason}`,
      // Add 写晚了，Wait 会提前放行，后面的关闭、计数都跟着出错
      ...(/closed channel|WaitGroup/.test(reason)
        ? findLateAdds(source).map((late) => `原因多半在这里：${late}，wg.Wait 可能等不到它`)
        : []),
    ].join('\n'),
    decisive: known?.decisive === true,
  };
}

function explainPanic(
  reason: string,
  output: string,
  source: GoSource,
  general: string | undefined,
): { note: string | undefined; where: string | undefined } {
  const frames = learnerFrames(output, source);
  const top = frames[0];
  const [, type, method] = /^\(?\*?(\w+)\)?\.(\w+)$/.exec(top?.call ?? '') ?? [];

  if (/nil pointer dereference/.test(reason) && top !== undefined && type !== undefined) {
    // 嵌入字段提升上来的方法由编译器生成，没有源码位置
    if (top.file === '<autogenerated>') {
      return {
        note: `${type} 的 ${method} 来自嵌入的字段，而这个字段是 nil：创建 ${type} 时没有给它赋值`,
        where: findDeclaration(source, new RegExp(String.raw`^func \w+\(.*\).*\b${type}\b`)),
      };
    }
    if (method === 'Error') {
      return {
        note: `返回的 error 里装着一个空的 *${type}。${TYPED_NIL_CAUSE}`,
        where: place(top, source),
      };
    }
  }
  if (/nil map/.test(reason) && top === undefined) {
    const raised = parseFrames(crashedStack(output)).find(
      ({ call }) => call !== 'panic' && !RUNTIME_CALL.test(call),
    );
    if (raised !== undefined && isGradeFrame(raised)) {
      return {
        note: '你的代码交给判题代码的 map 是 nil，往里写就会 panic：返回之前先用 make 创建',
        where: undefined,
      };
    }
  }
  if (/stack overflow/.test(reason) && top !== undefined) {
    // 最里面一层停在函数开头，外面一层才是调用自己的那一行
    const caller = frames.slice(1).find((frame) => frame.call === top.call);
    if (caller !== undefined) {
      const hint =
        method === undefined
          ? '检查递归有没有停下来的条件'
          : `想调用字段里同名的方法，要写成 x.字段.${method}(…)；x.${method}(…) 调的是自己`;
      return {
        note: `${method ?? bare(top.call)} 一直在调用自己，调用栈用完了。${hint}`,
        where: place(caller, source),
      };
    }
  }
  return { note: general, where: locate(crashedStack(output), source) ?? locate(output, source) };
}

/** 和 lesson-kit-go 里的说明一致 */
const TYPED_NIL_CAUSE =
  '函数返回了具体类型的 nil 指针（如 var e *MyError; return e），接口就不等于 nil。没有错误时直接写 return nil';

/** 单条用例在自己的进程里跑完之后的情况 */
/** 学习者自己写的测试编译没通过（LearnerTestsPass）：和练习编译不过时一样说明。不是这种情况时返回 undefined */
export function describeOwnTests(
  requirement: string,
  output: string,
  source: GoSource,
): CaseResult | undefined {
  const reported = REPORT_LINE.exec(output)?.[1];
  if (reported === undefined) return undefined;
  const { message, expected, build } = JSON.parse(reported) as Record<string, string>;
  const found =
    build === undefined ? undefined : describeCompileFailure(build, { ...source, ownTests: true });
  if (found === undefined) return undefined;
  const compiling = found.message?.startsWith('编译没通过：') === true;
  return {
    name: requirement,
    passed: false,
    message: compiling ? `你写的测试${found.message}` : message!,
    expected: expected!,
    actual: found.actual!,
    stack: found.stack!,
  };
}

export interface GoCaseRun {
  test: string;
  code: number | null;
  signal: string | null;
  output: string;
  /** 适配器等不到它自己结束，强制结束了 */
  killed: boolean;
  timeoutMs: number;
}

/** 开头是不可见字符，练习代码打印的内容不会和它混淆 */
const REPORT_LINE = new RegExp(String.raw`^\x02lessonkit(\{.*\})$`, 'm');

export function describeCase(
  requirement: string,
  run: GoCaseRun,
  source: GoSource,
  /** 练习代码里直接结束进程的位置，如 os.Exit、log.Fatal */
  exits: readonly string[],
  /** go vet 找到的被复制的锁，见 describeCopiedLocks */
  copiedLocks: readonly string[] = [],
): CaseResult {
  const { output, code, test } = run;
  const stack = output.replace(new RegExp(REPORT_LINE, 'gm'), '').trim();
  const fail = (message: string, expected: string, actual: string): CaseResult => ({
    name: requirement,
    passed: false,
    message,
    expected,
    actual,
    ...(stack === '' ? {} : { stack }),
  });

  const panic = /^(panic|fatal error): ([\s\S]*?)(?: \[recovered[^\]]*\])?\n/m.exec(output);
  const crash =
    panic === null || EXIT_ZERO.test(output)
      ? undefined
      : describePanic(panic[1]!, panic[2]!.trim(), output, source);
  const race = describeRace(output, source);
  if (crash?.decisive === true) {
    // 竞态报告里有另一半位置：谁关闭了 channel、谁还在发送
    const more = race?.expected === CHANNEL_CLOSING ? [race.actual] : [];
    return fail(crash.message, crash.expected, [crash.actual, ...more].join('\n'));
  }
  // 数据竞争是其他现象（结果偶尔不对、偶尔崩溃）的原因，先于它们说明
  if (copiedLocks.length > 0 && (race !== undefined || CONCURRENT_MAP.test(output))) {
    return fail(
      '多个 goroutine 同时改了同一份数据：代码里有锁，但锁被复制了，每个副本锁的是自己的那一把，等于没有加锁',
      '锁和它保护的数据始终是同一份：方法用指针接收者，带锁的结构体用指针传递',
      [...copiedLocks, ...(race === undefined ? [] : [race.actual])].join('\n'),
    );
  }
  if (race !== undefined) {
    const also = panic === null ? [] : [`程序还因此崩溃了：${panic[1]}: ${panic[2]!.trim()}`];
    return fail(race.message, race.expected, [race.actual, ...also].join('\n'));
  }

  const reported = REPORT_LINE.exec(output)?.[1];
  if (reported !== undefined) {
    const { message, expected, actual } = JSON.parse(reported) as Record<string, string>;
    return fail(message!, expected!, actual!);
  }

  const verdict = new RegExp(`^--- (PASS|FAIL|SKIP): ${test} `, 'm').exec(output)?.[1];
  if (code === 0 && verdict === 'PASS') return { name: requirement, passed: true };
  if (code === 0 && verdict === 'SKIP') {
    const unsupported = splitUnsupported(output);
    return unsupported === undefined
      ? { name: requirement, passed: false, skipped: true }
      : { name: requirement, passed: true, unsupported };
  }

  if (EXIT_ZERO.test(output)) return exited(0, locate(output, source));
  if (crash !== undefined) return fail(crash.message, crash.expected, crash.actual);
  if (run.killed) {
    return fail(
      `这条用例运行了 ${run.timeoutMs / 1000} 秒还没结束，已强制结束`,
      `${run.timeoutMs / 1000} 秒内结束`,
      '一直没有结束，也没能看到停在哪一行',
    );
  }
  if (verdict === undefined && code === 0) {
    return fail(
      '测试程序正常退出了，但这条用例没有运行',
      '判题的每条用例都实际运行',
      '练习代码可能改了测试程序的参数（os.Args、flag），去掉它',
    );
  }
  if (verdict === undefined) {
    if (code !== null) return exited(code, undefined);
    return {
      ...fail(KILLED_NOTE, '这条用例运行到结束', `信号 ${run.signal}`),
      skipped: true,
    };
  }

  // 判题代码没有用辅助包，自己写了 t.Fatalf：testing 给首行加上文件和行号，后续行多缩进四格
  const logs = [...output.matchAll(/^( +)\S*\.go:\d+: (.*)((?:\n\1 {4}.*)*)/gm)].map(
    ([, indent, head, rest]) => head! + rest!.replaceAll(`\n${indent}    `, '\n'),
  );
  const labelled = logs.map(describeLabelledFailure).find((parts) => parts !== undefined);
  return fail(
    labelled?.message ?? logs[0]?.split('\n')[0] ?? '这条要求没有满足，判题代码没有写原因',
    labelled?.expected ?? requirement,
    labelled?.actual ?? '没有做到，见上面的说明',
  );

  function exited(exitCode: number, where: string | undefined): CaseResult {
    const printed = lastPrinted(output);
    const places = where === undefined ? exits : [where];
    return fail(
      '代码调用了 os.Exit 或 log.Fatal，整个程序直接退出了，后面的代码都没有机会执行',
      '函数出错时返回 error，由调用它的 main 决定要不要退出',
      [
        `程序以退出码 ${exitCode} 退出`,
        ...(printed === undefined ? [] : [`退出前的最后一行输出：${printed}`]),
        ...(places.length === 0 ? [] : [`可能是这里：${places.join('、')}`]),
      ].join('\n'),
    );
  }
}

/** 程序自己的最后一行输出，不算测试框架的行 */
function lastPrinted(output: string): string | undefined {
  return output
    .split(/^panic: /m, 1)[0]!
    .split('\n')
    .findLast((line) => line.trim() !== '' && !/^(=== |--- |PASS$|FAIL$)/.test(line));
}
