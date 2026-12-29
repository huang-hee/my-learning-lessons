import { join } from 'node:path';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import { writeLog } from '../dev/write-log.ts';
import type * as MapModule from '../solution/src/context-map.ts';
import type * as Module from '../solution/src/index.ts';
import type { ContextRow, RunProgress, WriteOp } from '../solution/src/index.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const learner = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

function fail(what: string, expected: string, actual: string, cause?: unknown): never {
  throw new Error(`${what}\n期望：${expected}\n实际：${actual}`, { cause });
}

/** 调用被测函数；抛出异常时也写成三段 */
function call<T>(what: string, expected: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    return fail(
      what,
      expected,
      `抛出异常 ${error instanceof Error ? error.message : String(error)}`,
      error,
    );
  }
}

const show = (value: unknown) => inspect(value, { breakLength: Infinity, depth: 5 });

interface Problem {
  kind: string;
  fact: string;
  services?: string[];
  service?: string;
  owner?: string | null;
  runId?: string;
}

/** 只看约定的字段；服务名不计先后 */
function normalize(problem: Problem): Partial<Problem> {
  const { kind, fact, services, service, owner, runId } = problem;
  const picked = { kind, fact, services: services?.toSorted(), service, owner, runId };
  return Object.fromEntries(Object.entries(picked).filter(([, value]) => value !== undefined));
}

/** 逐条比较，不看先后：少报的写「没有」，多报的写出来 */
function expectProblems(what: string, expected: Problem[], run: () => Problem[]): void {
  const wanted = expected.map(normalize);
  const summary =
    wanted.length === 0 ? '一个问题也没有' : `报出 ${wanted.map((item) => show(item)).join('、')}`;
  const actual = call(what, summary, run);
  if (!Array.isArray(actual)) fail(what, summary, `返回了 ${show(actual)}`);
  const left = actual.map(normalize);
  for (const item of wanted) {
    const at = left.findIndex((other) => isDeepStrictEqual(other, item));
    if (at < 0) {
      const similar = left.filter(({ fact }) => fact === item.fact);
      fail(
        what,
        `有一条 ${show(item)}`,
        similar.length === 0
          ? `没有报出 ${item.fact} 的问题`
          : `关于 ${item.fact} 报的是 ${similar.map((other) => show(other)).join('、')}`,
      );
    }
    left.splice(at, 1);
  }
  if (left.length > 0) {
    fail(what, summary, `多报了 ${left.map((item) => show(item)).join('、')}`);
  }
}

const row = (id: string, owns: string[], replicas: string[] = []): ContextRow => ({
  id,
  owns,
  replicas,
});
const write = (service: string, fact: string, sync = false, runId = 'run-7'): WriteOp => ({
  service,
  fact,
  runId,
  sync,
});

test('两个服务都说拥有同一份数据时，报出这份数据和争着拥有它的服务', () => {
  expectProblems(
    '知识服务和企业连接器都说自己拥有 document，这里面没有 BFF。检查归属表。',
    [{ kind: 'many_owners', fact: 'document', services: ['knowledge', 'enterprise'] }],
    () =>
      learner.checkMap([
        row('bff', ['session']),
        row('knowledge', ['document', 'chunk']),
        row('enterprise', ['connector', 'document']),
      ]),
  );
  expectProblems(
    '三个服务都说自己拥有 execution，另外两个都说拥有 audit。检查归属表。',
    [
      { kind: 'many_owners', fact: 'execution', services: ['task', 'bff', 'enterprise'] },
      { kind: 'many_owners', fact: 'audit', services: ['bff', 'enterprise'] },
    ],
    () =>
      learner.checkMap([
        row('task', ['execution']),
        row('bff', ['execution', 'audit']),
        row('enterprise', ['audit', 'execution']),
      ]),
  );
});

test('有副本、找不到归属方的数据，报成没有归属方', () => {
  expectProblems(
    '桌面端和 BFF 都存着 note 的副本，没有人说自己拥有它。检查归属表。',
    [{ kind: 'no_owner', fact: 'note', services: ['desktop', 'bff'] }],
    () =>
      learner.checkMap([row('desktop', ['pending_note'], ['note']), row('bff', ['run'], ['note'])]),
  );
});

// 归属方故意不放在第一行，也不叫真实项目里的名字
const tidy = [
  row('desktop', ['pending_note'], ['note']),
  row('task', ['attempt', 'execution']),
  row('bff', ['note', 'session'], ['execution']),
];

test('不是归属方的服务写了数据，报出写入方、归属方和运行编号', () => {
  expectProblems(
    'execution 归任务执行器。桌面端手里没有副本，却改了 run-8 的 execution。对照写入。',
    [{ kind: 'not_owner', fact: 'execution', service: 'desktop', owner: 'task', runId: 'run-8' }],
    () => learner.checkWrites(tidy, [write('desktop', 'execution', false, 'run-8')]),
  );
  expectProblems(
    '归属表里没有 web 这一行，它同步了一份 session 存下来，没有登记成副本。对照写入。',
    [{ kind: 'not_owner', fact: 'session', service: 'web', owner: 'bff', runId: 'run-9' }],
    () => learner.checkWrites(tidy, [write('web', 'session', true, 'run-9')]),
  );
});

test('副本被直接改动时报出来，照着归属方同步时不报', () => {
  expectProblems(
    'BFF 存着 execution 的副本：先照着归属方同步了一次，又自己改了一次。对照写入。',
    [{ kind: 'replica_changed', fact: 'execution', service: 'bff', owner: 'task', runId: 'run-7' }],
    () => learner.checkWrites(tidy, [write('bff', 'execution', true), write('bff', 'execution')]),
  );
});

test('写了归属表里没有的数据，报成没有归属方', () => {
  expectProblems(
    '归属表里没有 invoice 这份数据，企业连接器写了它。对照写入。',
    [{ kind: 'no_owner', fact: 'invoice', service: 'enterprise', owner: null, runId: 'run-7' }],
    () => learner.checkWrites(tidy, [write('enterprise', 'invoice')]),
  );
  expectProblems(
    '归属表是空的，BFF 写了 session。对照写入。',
    [{ kind: 'no_owner', fact: 'session', service: 'bff', owner: null, runId: 'run-7' }],
    () => learner.checkWrites([], [write('bff', 'session')]),
  );
});

test('合规的归属表和写入不报任何问题，和各行的先后无关', () => {
  const writes = [
    write('bff', 'note'),
    write('desktop', 'note', true),
    write('desktop', 'pending_note'),
    write('task', 'execution'),
    write('bff', 'execution', true),
  ];
  for (const [order, rows] of [
    ['原来的顺序', tidy],
    ['倒过来的顺序', tidy.toReversed()],
  ] as const) {
    expectProblems(`每份数据只有一个归属方，归属表按${order}排。检查归属表。`, [], () =>
      learner.checkMap(rows),
    );
    expectProblems(
      `归属方写自己的数据，副本都照着归属方同步，归属表按${order}排。对照写入。`,
      [],
      () => learner.checkWrites(rows, writes),
    );
  }
});

function expectProgress(
  what: string,
  current: RunProgress,
  update: RunProgress,
  expected: RunProgress,
): void {
  const summary = show(expected);
  const actual = call(what, summary, () => learner.applyProgress({ ...current }, { ...update }));
  if (!isDeepStrictEqual(actual, expected)) fail(what, summary, show(actual));
}

test('采用序号更大的进度，重复和更旧的进度不生效', () => {
  const current: RunProgress = { status: 'waiting_approval', lastSeq: 5 };
  const newer: RunProgress = { status: 'running', lastSeq: 6 };
  expectProgress('现在是等待审批（序号 5），收到执行中（序号 6）。', current, newer, newer);
  expectProgress(
    '现在是等待审批（序号 5），才收到路上耽搁的执行中（序号 3）。',
    current,
    { status: 'running', lastSeq: 3 },
    current,
  );
  expectProgress(
    '现在是等待审批（序号 5），同一条进度又送来一次。',
    current,
    { ...current },
    current,
  );
});

test('已经结束的运行不再改变状态', () => {
  for (const status of ['completed', 'failed', 'cancelled'] as const) {
    const current: RunProgress = { status, lastSeq: 8 };
    expectProgress(
      `运行已经是 ${status}（序号 8），又收到执行中（序号 12）。`,
      current,
      { status: 'running', lastSeq: 12 },
      current,
    );
  }
  expectProgress(
    '运行已经完成（序号 8），又收到一次失败（序号 9）。',
    { status: 'completed', lastSeq: 8 },
    { status: 'failed', lastSeq: 9 },
    { status: 'completed', lastSeq: 8 },
  );
});

test('改好的归属表里每份数据只有一个归属方，和实际写入对得上', async () => {
  const { contextMap } = (await import(join(target, 'src', 'context-map.ts'))) as typeof MapModule;
  const what = '用 dev/write-log.ts 里的写入核对 contextMap。';
  const owners = new Map<string, string[]>();
  for (const { id, owns } of contextMap) {
    for (const fact of owns) owners.set(fact, [...(owners.get(fact) ?? []), id]);
  }
  // 表里的和写入记录里的都要看：写重了的数据可能还没有人写过
  for (const fact of new Set([...writeLog.map((write) => write.fact), ...owners.keys()])) {
    const found = owners.get(fact) ?? [];
    if (found.length !== 1) {
      fail(
        what,
        `${fact} 只有一个归属方`,
        found.length === 0 ? '没有归属方' : `${found.length} 个：${found.join('、')}`,
      );
    }
  }
  for (const { service, fact, sync } of writeLog) {
    const found = owners.get(fact) ?? [];
    if (!sync && found[0] !== service) {
      fail(what, `${fact} 归 ${service}，写入记录里是它自己决定写什么`, `归 ${found[0]}`);
    }
    const holder = contextMap.find(({ id }) => id === service);
    if (sync && !holder?.replicas.includes(fact)) {
      fail(what, `${service} 登记了 ${fact} 的副本`, '没有登记');
    }
  }
  for (const { id, replicas } of contextMap) {
    for (const fact of replicas) {
      if (writeLog.some((write) => write.service === id && write.fact === fact && write.sync)) {
        continue;
      }
      fail(
        what,
        `${id} 只登记自己真的存了的副本`,
        `登记了 ${fact}，写入记录里它没有同步过这份数据`,
      );
    }
  }
});
