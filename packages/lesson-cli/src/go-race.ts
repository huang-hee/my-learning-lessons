import type { GoSource } from './go-compile.ts';
import { isLearnerFrame, parseFrames, place, type Frame } from './go-stack.ts';

/**
 * 读懂 Go 竞态检测的报告。报告只说「两个 goroutine 同时访问了一个地址」，
 * 要按这个地址是什么、两边是谁来决定怎么改，不是每一种都该加锁。
 */

export interface Explained {
  message: string;
  expected: string;
  actual: string;
}

export const CHANNEL_CLOSING =
  'channel 只关闭一次，而且在全部发送都结束之后：几个 goroutine 一起发时，等它们都结束（wg.Wait）再由一处关闭';

const LOCK_IT = '共享的变量每次读写都加锁，或只由一个 goroutine 访问';

const WAIT_FOR_ALL =
  '函数返回之前、用到结果之前，先等它启动的 goroutine 全部结束，如 wg.Wait()，或从 channel 里收到结束的通知';

export const ADD_BEFORE_GO =
  '启动 goroutine 之前先调用 wg.Add（写在 go 语句的前面），goroutine 里只写 defer wg.Done()';

interface Access {
  write: boolean;
  /** 从里到外 */
  frames: Frame[];
  /** 练习代码里的位置；只经过判题代码时没有 */
  where: string | undefined;
  /** 启动这个 goroutine 的调用；主 goroutine 没有 */
  creator: Frame | undefined;
}

type Race = readonly [Access, Access];

function parseRaces(output: string, source: GoSource): Race[] {
  // 进程中途退出时，最后一份报告可能没有结尾的分隔线
  const blocks = output.matchAll(/^WARNING: DATA RACE\n([\s\S]*?)(?:^={18}$|$(?![\s\S]))/gm);
  return [...blocks].flatMap(([, block]) => {
    const sections = block!.split(/\n\n/);
    const accesses = sections.flatMap((section): Access[] => {
      const head =
        /^(?:previous )?(?:atomic )?(read|write) at \S+ by (?:(goroutine \d+)|main goroutine)/i.exec(
          section,
        );
      if (head === null) return [];
      const frames = parseFrames(section);
      const created = sections.find(
        (other) =>
          head[2] !== undefined && other.toLowerCase().startsWith(`${head[2].toLowerCase()} (`),
      );
      const own = frames.find((frame) => isLearnerFrame(frame, source));
      return [
        {
          write: head[1]!.toLowerCase() === 'write',
          frames,
          where: own === undefined ? undefined : place(own, source),
          creator: created === undefined ? undefined : parseFrames(created)[0],
        },
      ];
    });
    return accesses.length === 2 ? [[accesses[0]!, accesses[1]!] as const] : [];
  });
}

const inside =
  (pattern: RegExp) =>
  ({ frames: [top] }: Access): boolean =>
    top !== undefined && pattern.test(`${top.call} ${top.file}`);

/** 发送只读、关闭要写 channel 自己的地址 */
const onChannel = inside(/ runtime\/chan\.go$/);
/** sync.WaitGroup 的 Add 和 Wait 用这两个函数告诉竞态检测：它们不能同时发生 */
const onWaitGroup = inside(/^runtime\.race(?:read|write) /);
const onMap = inside(/^runtime\.map| runtime\/map| internal\/runtime\/maps\//);

const lines = (items: readonly (string | undefined)[]): string =>
  [...new Set(items.filter((item) => item !== undefined))].join('\n');

function describeChannel(race: Race): Explained {
  const closing = race.filter((access) => access.write);
  const sending = race.filter((access) => !access.write);
  const at = (what: string) => (access: Access) =>
    access.where === undefined ? undefined : `${what}：${access.where}`;
  return {
    message:
      sending.length === 0
        ? '同一个 channel 被两个 goroutine 各关了一次，后关的那次会 panic'
        : '还有 goroutine 在往 channel 里发送，channel 就被关闭了：关闭之后再发送会 panic',
    expected: CHANNEL_CLOSING,
    actual: lines([...closing.map(at('关闭')), ...sending.map(at('发送'))]),
  };
}

function describeWaitGroup(race: Race, source: GoSource): Explained {
  const adds = findLateAdds(source);
  const started = race.map(({ creator }) =>
    creator !== undefined && isLearnerFrame(creator, source)
      ? `没有被等到的 goroutine 从这里启动：${place(creator, source)}`
      : undefined,
  );
  return {
    message:
      'wg.Wait 没有等到全部 goroutine：它执行的时候，有的 wg.Add 还没有执行，它以为没有人要等，直接放行了',
    expected: ADD_BEFORE_GO,
    actual: lines(adds.length > 0 ? adds : started) || 'wg.Add 和 wg.Wait 同时在执行',
  };
}

const pairs = ([a, b]: Race): Race[] => [
  [a, b],
  [b, a],
];

const startedByLearner = ({ creator }: Access, source: GoSource): boolean =>
  creator !== undefined && isLearnerFrame(creator, source);

/**
 * 没有等 goroutine 结束，返回那个 goroutine。调用栈里有启动它的函数还不够：两边本来就要同时运行
 * （如边发内容边发心跳）时也是这样，那时要加锁。只认两种：练习的函数已经返回，判题代码在用结果；
 * 启动它的函数自己直接去读它写的变量。
 */
function findUnwaited(race: Race, source: GoSource): Access | undefined {
  return pairs(race).find(([one, other]) => {
    if (!startedByLearner(one, source)) return false;
    if (other.where === undefined) return !startedByLearner(other, source);
    return one.write && !other.write && other.frames[0]?.call === one.creator?.call;
  })?.[0];
}

/** 启动 goroutine 的函数经过标准库（如 strings.Join）去读它写的变量：也可能是没有等，但不能断定 */
function mayBeUnwaited(race: Race, source: GoSource): boolean {
  return pairs(race).some(
    ([one, other]) =>
      one.write &&
      !other.write &&
      startedByLearner(one, source) &&
      other.frames.find((frame) => isLearnerFrame(frame, source))?.call === one.creator?.call,
  );
}

/** 两边在哪里读写；只写出练习代码里的 */
function listAccesses([a, b]: Race): string[] {
  if (a.where !== undefined && a.where === b.where && a.write === b.write) {
    return [`两个 goroutine 都在${a.write ? '写' : '读'}：${a.where}`];
  }
  return [a, b].flatMap(({ write, where }) =>
    where === undefined ? [] : [`一个 goroutine 在${write ? '写' : '读'}：${where}`],
  );
}

/** 有竞态报告时，按涉及的是什么给说明；一次运行有好几份报告时，先说最能指明原因的那一种 */
export function describeRace(output: string, source: GoSource): Explained | undefined {
  const races = parseRaces(output, source);
  if (races.length === 0) return undefined;

  const waitGroup = races.find((race) => race.every(onWaitGroup));
  if (waitGroup !== undefined) return describeWaitGroup(waitGroup, source);
  const channel = races.find((race) => race.every(onChannel) && race.some(({ write }) => write));
  if (channel !== undefined) return describeChannel(channel);

  const [race] = races;
  const [first, second] = race!;
  if (race!.some(onMap)) {
    return {
      message: '多个 goroutine 同时读写同一个 map：map 不能一边写一边用，哪怕用的是不同的键',
      expected: '每次读写这个 map 都加同一把锁，或只由一个 goroutine 访问它',
      actual: lines(listAccesses(race!)),
    };
  }
  const unwaited = findUnwaited(race!, source);
  if (unwaited !== undefined) {
    const adds = findLateAdds(source);
    return {
      message:
        '没有等 goroutine 结束就往下走了：它还在读写一个变量，启动它的那一边已经在用同一个变量',
      expected: WAIT_FOR_ALL,
      actual: lines([
        ...listAccesses(race!),
        `这个 goroutine 从这里启动：${place(unwaited.creator!, source)}`,
        ...adds,
      ]),
    };
  }
  if ((first.where === undefined) !== (second.where === undefined)) {
    return {
      message:
        '你的代码和调用方在同时用同一份数据：多半是把内部的切片、map 或指针直接交了出去，或者直接存下了传进来的那一份',
      expected: '持有锁的时候复制一份再返回或保存，如 slices.Clone、maps.Clone',
      actual: lines([...listAccesses(race!), '调用方在锁外面用着同一份数据']),
    };
  }
  return {
    message:
      '检测到数据竞争：两个 goroutine 同时访问同一个变量，其中至少一个在写，没有用锁或 channel 隔开',
    expected: mayBeUnwaited(race!, source)
      ? `${LOCK_IT}；如果是等它算完才用，先等它结束，如 wg.Wait()`
      : LOCK_IT,
    actual:
      lines([
        ...listAccesses(race!),
        ...race!.map(({ creator }) =>
          creator !== undefined && isLearnerFrame(creator, source)
            ? `其中的 goroutine 从这里启动：${place(creator, source)}`
            : undefined,
        ),
      ]) || '两边都在判题代码里，用的是你的代码返回的数据',
  };
}

/**
 * 写在 goroutine 第一行的 wg.Add：Wait 可能先执行。只认声明成 sync.WaitGroup 的变量，
 * atomic 的计数器也有 Add，那样写没有问题。
 */
export function findLateAdds(source: GoSource): string[] {
  return [...source.files].flatMap(([file, text]) =>
    [
      ...text.matchAll(/\bgo func\([^)]*\)\s*\{\s*(?:\/\/.*\n\s*)*((?:\w+\.)*(\w+))\.Add\(/g),
    ].flatMap((match) => {
      const [all, variable, name] = match;
      const declared = new RegExp(
        String.raw`\b${name}\b(?:\s*,\s*\w+)*\s*(?::?=\s*)?(?:&|\*|new\()?sync\.WaitGroup\b`,
      );
      if (!declared.test(text)) return [];
      const line = text.slice(0, match.index + all.length).split('\n').length;
      return [`${source.display}${file} 第 ${line} 行：${variable}.Add 写在了 goroutine 里面`];
    }),
  );
}
