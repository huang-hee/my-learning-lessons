import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { afterAll, beforeAll, test } from 'vitest';
import { Failure } from '../../5-8-react-flow-basics/dev/flow-page.ts';
import { PageBuildError } from '../../5-8-react-flow-basics/dev/serve.ts';
import { Bench, graphOf, type ServerCode } from './bench.ts';
import { flow as sampleFlow, recorded, recordedRun, type Recorded } from './recorded.ts';
import { RunLesson, where, type RunPage } from './run-page.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const at = (...places: string[]) => where(target, ...places);

/** 读者的一个文件。文件不在、语法有误时，说明是哪一个 */
async function load<T>(file: string): Promise<T> {
  const path = join(target, 'src', file);
  if (!existsSync(path)) throw new Failure(`读取 src/${file}。`, '有这个文件', '没有找到');
  try {
    return (await import(/* @vite-ignore */ path)) as T;
  } catch (error) {
    throw new Failure(`运行 src/${file}。`, '没有报错', String(error));
  }
}

// ---- 页面 ----

declare global {
  /** 一张卡片上先后出现过的文字 */
  var __seen: string[];
}

let lesson: RunLesson;
let broken: PageBuildError | undefined;
beforeAll(async () => {
  try {
    lesson = await RunLesson.open(target);
  } catch (error) {
    // 代码打包不了：每条页面的要求都用这份说明报告
    if (!(error instanceof PageBuildError)) throw error;
    broken = error;
  }
}, 90_000);
afterAll(() => lesson?.close());

/** 每条要求打开一个新页面，有自己的服务端，所以几条可以同时判 */
function onPage(name: string, run: (page: RunPage) => Promise<void>) {
  test.concurrent(name, { timeout: 60_000 }, async () => {
    if (broken) throw broken;
    const page = await lesson.page();
    try {
      await run(page);
    } finally {
      await page.close();
    }
  });
}

const SAMPLE = ['policy', 'region', 'amount', 'branch', 'over', 'normal'];

/** 页面打开一次运行，服务端做到了第 seq 个事件 */
async function watch(page: RunPage, run: Recorded, seq: number): Promise<string> {
  page.backend.versions.push(run.graph);
  page.backend.save(run, seq);
  const { id } = run.runs[0]!;
  await page.visit(id);
  if (seq < run.events.length) await page.connected(id);
  return id;
}

const words = {
  pending: '等待中',
  running: '正在执行',
  waiting_approval: '等人确认',
  completed: '已完成',
  failed: '失败',
  skipped: '已跳过',
  cancelled: '已取消',
  blocked: '没有轮到',
};
const listed = (items: readonly string[]) => items.join('、') || '没有';

/** 等卡片上的状态变成期望的样子。expected 按 SAMPLE 的次序写 */
async function expectCards(page: RunPage, action: string, expected: string[], hint: string) {
  await page.flow.expect(
    action,
    async () => {
      const cards = await page.cards();
      return SAMPLE.map((id) => {
        const found = Object.values(words).filter((word) => cards[id]?.includes(word));
        return `${id} ${found.join('和') || '没有状态'}`;
      });
    },
    SAMPLE.map((id, index) => `${id} ${expected[index]}`),
    { said: listed, hint },
  );
}

/** 每条连线画的是实线还是虚线 */
function dashes(page: RunPage): Promise<string[]> {
  return page.flow.page.run(() =>
    [...document.querySelectorAll<SVGPathElement>('path.react-flow__edge-path')].map((path) =>
      getComputedStyle(path).strokeDasharray === 'none' ? '实线' : '虚线',
    ),
  );
}

// ---- 服务端 ----

async function bench(options?: ConstructorParameters<typeof Bench>[1]) {
  const [{ createRuns }, { StepError }] = await Promise.all([
    load<Pick<ServerCode, 'createRuns'>>('server/runs.ts'),
    load<Pick<ServerCode, 'StepError'>>('server/nodes.ts'),
  ]);
  return { table: new Bench({ createRuns, StepError }, options), StepError };
}

function same(action: string, actual: unknown, expected: unknown, hint: string) {
  if (isDeepStrictEqual(actual, expected)) return;
  const said = (value: unknown) =>
    Array.isArray(value) && value.every((item) => typeof item !== 'object' || item === null)
      ? listed(value.map((item) => String(item ?? '没有')))
      : typeof value === 'string'
        ? value
        : (JSON.stringify(value) ?? '还没有开始执行');
  throw new Failure(action, said(expected), said(actual), hint);
}

const statusList = (table: Bench, id: string) =>
  Object.entries(table.statuses(id)).map(([node, status]) => `${node} ${status}`);

/** 限时等一次运行结束。一直停在正在执行，也要能给出说明 */
async function ended(table: Bench, id: string, action: string, hint: string) {
  const end = Date.now() + 2000;
  const isOver = () => ['completed', 'failed', 'cancelled'].includes(table.run(id).status);
  while (!isOver() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 5));
  if (!isOver())
    throw new Failure(
      action,
      '运行有个结论：完成、失败或取消',
      `2 秒后还是 ${table.run(id).status}，步骤是 ${listed(statusList(table, id))}`,
      hint,
    );
  await table.settle();
}

// ---- 第 1 步 ----

type Apply = typeof import('../solution/src/shared/apply.ts');

function freeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
}

test('只凭事件算出的运行，和执行器手里的逐个字段相同', async () => {
  const { applyEvent } = await load<Apply>('shared/apply.ts');
  const hint = at('shared/apply.ts applyToNode', 'shared/apply.ts applyEvent');
  for (const { title, events, runs } of recorded) {
    let run = freeze(structuredClone(runs[0]!));
    for (const [index, event] of events.entries()) {
      const action = `一次「${title}」的运行，用第 ${event.seq} 个事件 ${event.type} 算出新的状态。`;
      let next;
      try {
        next = applyEvent(run, freeze(structuredClone(event)));
      } catch (error) {
        const reason = String(error).includes('read only')
          ? '改了传进来的对象'
          : `抛出了 ${String(error)}`;
        throw new Failure(action, '返回新的运行，不改传进来的', reason, hint);
      }
      const expected = runs[index + 1]!;
      for (const [id, node] of Object.entries(expected.nodes))
        for (const field of Object.keys(node) as (keyof typeof node)[])
          same(
            `${action}看步骤 ${id} 的 ${field}。`,
            next.nodes[id]?.[field] ?? null,
            node[field],
            hint,
          );
      for (const field of Object.keys(expected) as (keyof typeof expected)[])
        same(`${action}看运行的 ${field}。`, next[field] ?? null, expected[field], hint);
      run = freeze(next);
    }
  }
});

onPage('事件按序号只用一次，中间缺了就重新取快照', async (page) => {
  const run = recordedRun('做完');
  const hint = at('runStore.ts receive');
  await watch(page, run, 3);
  page.backend.advance(run, 6);
  await expectCards(
    page,
    '「核对地区」做完了。',
    ['已完成', '已完成', '正在执行', '等待中', '等待中', '等待中'],
    hint,
  );
  // 重连之后，第 4 个和第 6 个又来了一遍，接着是新的第 7 个
  await page.flow.page.run(() => {
    const card = document.querySelector<HTMLElement>('.react-flow__node[data-id="region"]')!;
    globalThis.__seen = [];
    new MutationObserver(() => globalThis.__seen.push(card.innerText)).observe(card, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  page.backend.advance(run, 7, [4, 6, 7]);
  const again = '重连之后，第 4 个（核对地区开始）和第 6 个事件又来了一遍，接着是新的第 7 个。';
  await expectCards(
    page,
    again,
    ['已完成', '已完成', '已完成', '等待中', '等待中', '等待中'],
    hint,
  );
  const seen = await page.flow.page.run(() => globalThis.__seen);
  if (seen.some((text) => text.includes(words.running)))
    page.flow.fail(
      `${again}看「核对地区」的卡片。`,
      '一直是「已完成」',
      '中间变回过「正在执行」',
      hint,
    );
  page.backend.advance(run, 11, [11]);
  await expectCards(
    page,
    '第 8～10 个事件丢了，直接收到第 11 个。',
    ['已完成', '已完成', '已完成', '已完成', '正在执行', '已跳过'],
    hint,
  );
});

/** 画布下面的话把这几样都说清了就行，措辞不限。一样有几种说法时，说中一种就算 */
function expectSaid(page: RunPage, action: string, expected: string, ...parts: string[][]) {
  return page.flow.expect(
    `${action}看画布下面 role="status" 的文字。`,
    async () => {
      const text = await page.message();
      return parts.every((ways) => ways.some((way) => text.includes(way))) ? expected : text;
    },
    expected,
    { said: (value) => value || '没有文字', hint: at('runStore.ts say', 'runStore.ts receive') },
  );
}

onPage('卡片和连线跟着状态变，状态写成文字，做完一步会读出来', async (page) => {
  const run = recordedRun('做完');
  await watch(page, run, 3);
  page.backend.advance(run, 5);
  await expectCards(
    page,
    '「核对地区」和「核对金额」同时开始。',
    ['已完成', '正在执行', '正在执行', '等待中', '等待中', '等待中'],
    at('RunCard.tsx StepStatus', 'RunCard.tsx RunCard'),
  );
  page.backend.advance(run, 7);
  await expectSaid(
    page,
    '「核对金额」做完了。',
    '写明「核对金额」已完成',
    ['核对金额'],
    ['完成', '做完'],
  );
  page.backend.advance(run, 13);
  await expectCards(
    page,
    '运行结束，走的是「超出上限」。',
    ['已完成', '已完成', '已完成', '已完成', '已完成', '已跳过'],
    at('RunCard.tsx StepStatus', 'RunCard.tsx RunCard'),
  );
  await page.flow.expect(
    '看 7 条连线：第 5 条从「未超上限」出来，没有数据。',
    () => dashes(page),
    ['实线', '实线', '实线', '实线', '虚线', '实线', '实线'],
    { said: listed, hint: at('RunEdge.tsx linkState', 'RunEdge.tsx RunEdge') },
  );

  const failed = recordedRun('失败');
  const broke = failed.events.findIndex(({ type }) => type === 'node.failed');
  page.backend.save(failed, broke);
  await page.visit(failed.runs[0]!.id);
  await page.connected(failed.runs[0]!.id);
  page.backend.advance(failed, broke + 1);
  await expectSaid(
    page,
    '「核对地区」失败了，原因是「地区表里没有这个城市」。',
    '写明「核对地区」失败，和它的原因',
    ['核对地区'],
    ['失败', '出错'],
    ['地区表里没有这个城市'],
  );
  page.backend.advance(failed, failed.events.length);
  await expectCards(
    page,
    '打开一次失败的运行：「核对地区」失败，「起草通知」都没有轮到。',
    ['已完成', '失败', '已完成', '等待中', '等待中', '等待中'].map((word) =>
      word === '等待中' ? '没有轮到' : word,
    ),
    at('RunCard.tsx StepStatus', 'RunCard.tsx RunCard'),
  );
  const { region } = await page.cards();
  if (!region!.includes('地区表里没有这个城市'))
    page.flow.fail(
      '「核对地区」失败了，看它的卡片。',
      '卡片上写着原因「地区表里没有这个城市」',
      region!,
      at('RunCard.tsx StepStatus', 'RunCard.tsx RunCard'),
    );
});

onPage('一个步骤变了，只重新渲染它那张卡片', async (page) => {
  const run = recordedRun('做完');
  await watch(page, run, 5);
  await expectCards(
    page,
    '「核对地区」和「核对金额」正在执行。',
    ['已完成', '正在执行', '正在执行', '等待中', '等待中', '等待中'],
    at('RunCard.tsx StepStatus', 'RunCard.tsx RunCard'),
  );
  await page.flow.page.settle();
  await page.resetCounts();
  page.backend.advance(run, 6);
  await expectCards(
    page,
    '「核对地区」做完了。',
    ['已完成', '已完成', '正在执行', '等待中', '等待中', '等待中'],
    at('RunCard.tsx StepStatus', 'RunCard.tsx RunCard'),
  );
  const counts = await page.counts();
  same(
    '「核对地区」做完了，数每张卡片重新渲染了没有。',
    SAMPLE.filter((id) => counts[id]),
    ['region'],
    at('RunCard.tsx StepStatus', 'RunCard.tsx RunCard'),
  );
});

// ---- 第 2 步 ----

test('轮到的步骤同时开始，不超过上限', async () => {
  const hint = at('server/engine.ts startReady', 'server/engine.ts startEngine');
  const { table } = await bench({ limit: 2 });
  const five = ['a', 'b', 'c', 'd', 'e'];
  const id = table.start(graphOf(Object.fromEntries(five.map((name) => [name, 'policy'])), []));
  await table.settle();
  const started = () => table.calls.map((call) => call.id);
  same('五个步骤都不用等上游，上限是 2，开始运行。', started(), ['a', 'b'], hint);
  await table.finish('b');
  same('b 做完，空出一个位置。', started(), ['a', 'b', 'c'], hint);
  await table.finish('a');
  await table.finish('c');
  same('a 和 c 也做完了。', started(), five, hint);
  await table.finish('d');
  await table.finish('e');
  await ended(table, id, '五个步骤都做完了。', hint);
  same(
    '看这次运行。',
    [table.run(id).status, `最多同时 ${table.most} 个`],
    ['completed', '最多同时 2 个'],
    hint,
  );
});

test('汇合的步骤等所有上游有了结论，按连线的次序收数据', async () => {
  const hint = at('server/engine.ts readInputs');
  const { table } = await bench();
  const graph = graphOf(
    { start: 'policy', region: 'region', amount: 'amount', other: 'region', merge: 'draft' },
    [
      'start.citation > region.citation',
      'start.citation > amount.citation',
      'start.citation > other.citation',
      'region.decision > merge.decision',
      'amount.decision > merge.decision',
      'other.decision > merge.material',
    ],
  );
  const id = table.start(graph);
  await table.settle();
  same(
    '起点「读取制度」开始执行，看它收到的数据。',
    table.call('start')?.inputs,
    { city: '上海', amount: 820 },
    hint,
  );
  await table.finish('start');
  await table.finish('amount', { decision: { result: 'c2', text: '金额' } });
  await table.finish('other', { citation: {}, decision: { result: 'c1', text: '材料' } });
  same('「起草通知」有三个上游，做完了两个。', table.statuses(id)['merge'], 'pending', hint);
  await table.finish('region', { citation: {}, decision: { result: 'c1', text: '地区' } });
  same(
    '三个上游都做完了，金额比地区先做完。看「起草通知」收到的数据，先连的是地区。',
    table.call('merge')?.inputs,
    {
      decision: [
        { result: 'c1', text: '地区' },
        { result: 'c2', text: '金额' },
      ],
      material: { result: 'c1', text: '材料' },
    },
    hint,
  );
});

test('没走到的分支标成已跳过，运行照样完成', async () => {
  const hint = at('server/engine.ts startReady', 'server/engine.ts readInputs');
  const { table } = await bench();
  const graph = graphOf(
    {
      start: 'policy',
      amount: 'amount',
      choose: 'branch',
      late: 'draft',
      yes: 'draft',
      no: 'draft',
      join: 'draft',
    },
    [
      'start.citation > amount.citation',
      'amount.decision > choose.value',
      'choose.case:c1 > yes.decision',
      'choose.case:c2 > no.decision',
      'no.review > late.decision',
      'yes.review > join.decision',
      'no.review > join.decision',
    ],
  );
  const id = table.start(graph);
  await table.settle();
  await table.finish('start');
  await table.finish('amount', { decision: { result: 'c1', text: '超出' } });
  same(
    '条件分支选了 c1。no 接在 c2 上，late 接在 no 后面。',
    statusList(table, id),
    [
      'start completed',
      'amount completed',
      'choose completed',
      'late skipped',
      'yes running',
      'no skipped',
      'join pending',
    ],
    hint,
  );
  await table.finish('yes');
  same(
    'join 的两个上游，yes 做完了，no 跳过了。',
    table.call('join')?.inputs,
    { decision: [{ result: 'c1', text: 'yes' }] },
    hint,
  );
  await table.finish('join');
  await ended(table, id, '能做的都做完了。', at('server/engine.ts finish'));
  const { status, output } = table.run(id);
  same(
    '能做的都做完了，看运行的结果。',
    { status, output },
    { status: 'completed', output: { join: { review: { result: 'c1', text: 'join' } } } },
    at('server/engine.ts finish'),
  );
});

// ---- 第 3 步 ----

test('暂时的问题自动再试，失败后在途的做完，不再开始新的', async () => {
  const hint = at('server/engine.ts execute');
  const { table, StepError } = await bench();
  const graph = graphOf(
    { start: 'policy', region: 'region', amount: 'amount', after: 'draft', end: 'draft' },
    [
      'start.citation > region.citation',
      'start.citation > amount.citation',
      'amount.decision > after.decision',
      'region.decision > end.decision',
    ],
  );
  const id = table.start(graph);
  await table.settle();
  await table.finish('start');
  await table.fail('region', new StepError('unavailable', '连不上地区表', { again: true }));
  const region = () => table.run(id).nodes['region']!;
  same(
    '「核对地区」暂时连不上，它最多可以试 2 次。',
    [region().status, `第 ${region().attempts} 次`, region().error?.code],
    ['running', '第 2 次', 'unavailable'],
    hint,
  );
  const [first, second] = table.calls.filter((call) => call.id === 'region');
  same('两次尝试拿到的 key。', second?.key, first?.key, at('server/engine.ts tryOnce'));
  await table.fail('region', new StepError('unknown_city', '没有这个城市'));
  same(
    '第 2 次说城市不存在，再试也没有用。「核对金额」还在执行。',
    [region().status, region().error?.code, table.run(id).status],
    ['failed', 'unknown_city', 'running'],
    hint,
  );
  await table.finish('amount');
  await ended(
    table,
    id,
    '「核对金额」也做完了。',
    at('server/engine.ts finish', 'server/engine.ts step'),
  );
  same(
    '「核对金额」也做完了，接在它后面的 after 本来可以开始。',
    statusList(table, id),
    ['start completed', 'region failed', 'amount completed', 'after pending', 'end pending'],
    at('server/engine.ts step', 'server/engine.ts startReady'),
  );
  same(
    '看运行的结论。',
    { status: table.run(id).status, error: table.run(id).error },
    { status: 'failed', error: { code: 'unknown_city', message: '没有这个城市' } },
    at('server/engine.ts finish'),
  );

  // 一直没有回应的步骤，到时间就算这一次没做成
  const slow = await bench({ seconds: 0.03 });
  const stuck = slow.table.start(graphOf({ start: 'policy' }, []));
  await ended(
    slow.table,
    stuck,
    '一个步骤一直没有回应，它最多等 0.03 秒。',
    at('server/engine.ts tryOnce'),
  );
  same(
    '一个步骤一直没有回应，它最多等 0.03 秒，可以试 2 次。',
    [slow.table.calls.length, slow.table.run(stuck).error?.code],
    [2, 'unavailable'],
    at('server/engine.ts tryOnce', 'server/engine.ts problemOf'),
  );
  same(
    '超时以后，看交给步骤的 signal。',
    slow.table.calls[0]?.signal.aborted,
    true,
    at('server/engine.ts tryOnce'),
  );

  // 送错端口，下游会悄悄跳过，所以要算失败
  const wrong = await bench();
  const lost = wrong.table.start(
    graphOf({ start: 'policy', region: 'region' }, ['start.citation > region.citation']),
  );
  await wrong.table.settle();
  await wrong.table.finish('start', { quotation: {} });
  await ended(
    wrong.table,
    lost,
    '「读取制度」把数据送到了不存在的端口。',
    at('server/engine.ts checkOutputs'),
  );
  same(
    '「读取制度」把数据送到了不存在的端口。',
    statusList(wrong.table, lost),
    ['start failed', 'region pending'],
    at('server/engine.ts checkOutputs', 'server/engine.ts tryOnce'),
  );
});

test('重试是新的一次运行，沿用做完的，旧的不变', async () => {
  const hint = at('server/runs.ts retry');
  const { table, StepError } = await bench();
  const graph = graphOf(
    {
      start: 'policy',
      region: 'region',
      amount: 'amount',
      choose: 'branch',
      yes: 'draft',
      no: 'draft',
      end: 'draft',
    },
    [
      'start.citation > region.citation',
      'start.citation > amount.citation',
      'amount.decision > choose.value',
      'choose.case:c1 > yes.decision',
      'choose.case:c2 > no.decision',
      'region.decision > end.decision',
    ],
  );
  const id = table.start(graph);
  await table.settle();
  await table.finish('start');
  await table.finish('amount', { decision: { result: 'c1', text: '超出' } });
  await table.finish('yes');
  await table.fail('region', new StepError('unknown_city', '没有这个城市'));
  await ended(table, id, '「核对地区」失败了。', at('server/engine.ts finish'));

  const old = structuredClone(table.run(id));
  const before = table.calls.length;
  // 重试之前发布了新的一版，重试的仍是原来那一版
  table.runs.publish('judge', JSON.stringify(graphOf({ other: 'policy' }, [])));
  let next: string;
  try {
    next = table.runs.retry(id).id;
  } catch (error) {
    throw new Failure('重试这次失败的运行。', '得到新的运行', `抛出了 ${String(error)}`, hint);
  }
  const refusal = (runId: string) => {
    try {
      table.runs.retry(runId);
      return '没有报错，又开始了一次';
    } catch (error) {
      return (error as { status?: number }).status === 409 ? '拒绝了' : String(error);
    }
  };
  await table.settle();
  same(
    '重试这次失败的运行，看重新执行了哪些步骤。',
    table.calls.slice(before).map((call) => call.id),
    ['region'],
    hint,
  );
  const run = table.run(next);
  same(
    '看新的运行。',
    [
      run.id === id ? '还是原来的编号' : '新的编号',
      run.retry_of,
      run.root_id,
      `第 ${run.workflow_version} 版`,
    ],
    ['新的编号', id, id, '第 1 版'],
    hint,
  );
  same(
    '看新的运行里，哪些步骤的 reused 是 true。',
    Object.entries(run.nodes)
      .filter(([, node]) => node.reused)
      .map(([nodeId]) => nodeId),
    ['start', 'amount', 'choose', 'yes', 'no'],
    hint,
  );
  same(
    '看新的运行的前几个事件：沿用的步骤各有一个。',
    table
      .events(next)
      .slice(0, 7)
      .map(({ type, data }) => ('node_id' in data ? `${type} ${data.node_id}` : type)),
    [
      'run.started',
      'node.completed start',
      'node.completed amount',
      'node.completed choose',
      'node.completed yes',
      'node.skipped no',
      'node.started region',
    ],
    at('server/engine.ts begin', 'server/engine.ts startEngine'),
  );
  const [failed, again] = table.calls.filter((call) => call.id === 'region');
  same(
    '两次运行里，「核对地区」拿到的 key。',
    again?.key,
    failed?.key,
    at('server/engine.ts tryOnce', 'server/runs.ts retry'),
  );
  same('重试的那次还在执行，这时又重试它。', refusal(next), '拒绝了', hint);
  await table.finish('region');
  await table.finish('end');
  await ended(table, next, '重试的那次都做完了。', hint);
  same('重试的那次已经完成，这时又重试它。', refusal(next), '拒绝了', hint);
  same('重试的那次做完了，看旧的运行。', table.run(id), old, hint);

  same('在旧的运行上再点一次重试。它已经重试过了。', refusal(id), '拒绝了', hint);
});

test('取消会通知在途的步骤，做完的和失败的都留着，迟到的结果不算', async () => {
  const hint = at('server/engine.ts stop');
  const { table, StepError } = await bench();
  const graph = graphOf(
    { start: 'policy', region: 'region', amount: 'amount', other: 'region', end: 'draft' },
    [
      'start.citation > region.citation',
      'start.citation > amount.citation',
      'start.citation > other.citation',
      'amount.decision > end.decision',
    ],
  );
  const id = table.start(graph);
  await table.settle();
  await table.finish('start');
  await table.finish('other');
  await table.fail('region', new StepError('unknown_city', '没有这个城市'));
  table.runs.cancel(id);
  await table.settle();
  const action = '「核对地区」失败了，「核对金额」还在执行，这时点取消。';
  same(
    action,
    statusList(table, id),
    ['start completed', 'region failed', 'amount cancelled', 'other completed', 'end pending'],
    hint,
  );
  same(
    `${action}看「核对地区」的错误。`,
    table.run(id).nodes['region']!.error?.code,
    'unknown_city',
    hint,
  );
  same(`${action}看交给「核对金额」的 signal。`, table.call('amount')?.signal.aborted, true, hint);
  same(`${action}看运行的状态。`, table.run(id).status, 'cancelled', hint);

  const before = table.events(id).length;
  await table.finish('amount');
  table.runs.cancel(id);
  await table.settle();
  same(
    '「核对金额」没有理会通知，还是送来了结果；又点了一次取消。看事件有没有变多。',
    [table.events(id).length, table.events(id).at(-1)?.type, table.statuses(id)['amount']],
    [before, 'run.cancelled', 'cancelled'],
    at('server/engine.ts execute', 'server/engine.ts stop'),
  );
});

// ---- 第 4 步 ----

onPage('刷新和断线以后接着收，结束了、换了运行就断开', async (page) => {
  const run = recordedRun('做完');
  const hint = at('runStore.ts openRun', 'runStore.ts connect');
  const id = await watch(page, run, 5);
  page.backend.advance(run, 6);
  const running = ['已完成', '已完成', '正在执行', '等待中', '等待中', '等待中'];
  await expectCards(page, '「核对地区」做完了。', running, hint);
  await page.flow.expect(
    '看着一次运行，没有选中步骤。看页面占着哪些连接。',
    () => Promise.resolve(page.backend.connected()),
    [`/api/runs/${id}/events`],
    {
      said: (paths) => `${paths.length} 条：${listed(paths)}`,
      hint: at('runStore.ts openRun', 'runStore.ts connect'),
    },
  );
  await page.flow.restart();
  await expectCards(page, '刷新页面。', running, hint);
  await page.connected(id);
  page.backend.advance(run, 7);
  await expectCards(
    page,
    '刷新以后，「核对金额」做完了。',
    ['已完成', '已完成', '已完成', '等待中', '等待中', '等待中'],
    hint,
  );
  page.backend.cut(`/api/runs/${id}/events`);
  page.backend.advance(run, 11, []);
  await page.connected(id);
  await expectCards(
    page,
    '断线期间又有 4 个事件，重新连上以后。',
    ['已完成', '已完成', '已完成', '已完成', '正在执行', '已跳过'],
    hint,
  );
  const reconnecting = (action: string, expected: boolean) =>
    page.flow.expect(action, async () => (await page.summary()).includes('正在重连'), expected, {
      said: (value) => (value ? '写着「连接断开，正在重连」' : '没有写连接断开'),
      hint,
    });
  await reconnecting('断线以后又连上了。看页面右上角。', false);
  page.backend.advance(run, 13);
  await expectCards(
    page,
    '运行结束。',
    ['已完成', '已完成', '已完成', '已完成', '已完成', '已跳过'],
    hint,
  );
  const asked = () => page.backend.requests.filter((request) => request.endsWith('/events')).length;
  const before = asked();
  await new Promise((resolve) => setTimeout(resolve, 400));
  same(
    '运行结束 400 毫秒以后，服务端让断线的页面隔 50 毫秒重连。看页面还连了几次事件接口。',
    asked() - before,
    0,
    at('runStore.ts receive', 'runStore.ts connect'),
  );

  // 服务重启：浏览器收到 503 就放弃了，要靠页面自己再来
  const other = recordedRun('取消');
  page.backend.save(other, 5);
  const otherId = other.runs[0]!.id;
  await page.visit(otherId);
  await page.connected(otherId);
  const cutOther = () => {
    page.backend.down = true;
    page.backend.cut(`/api/runs/${otherId}/events`);
  };
  await page.refused(async () => {
    cutOther();
    await reconnecting('服务正在重启，关于运行的接口都回答 503。看页面右上角。', true);
  }, `/api/runs/${otherId}`);
  // 断开的时候，又多了一次运行
  const added = recordedRun('失败');
  page.backend.save(added, 1);
  page.backend.down = false;
  await page.connected(otherId);
  const hasty = page.backend.waits.find(({ after }) => after < 900);
  if (hasty)
    page.flow.fail(
      hasty.refused.endsWith('/events')
        ? '事件接口回答 503，浏览器放弃了重连。'
        : '重新打开这次运行，取快照也回答 503。',
      '隔 1 秒再打开这次运行',
      `隔了 ${Math.round(hasty.after)} 毫秒就又去取快照`,
      hint,
    );
  const back = '服务重启好了，页面又连上了。';
  await reconnecting(`${back}看页面右上角。`, false);
  await page.flow.expect(
    `${back}看画布下面的话。`,
    async () => (await page.message()).includes('服务正在重启'),
    false,
    { said: (value) => (value ? '还写着「服务正在重启」' : '不再写「服务正在重启」'), hint },
  );
  await page.flow.expect(
    `断开的时候多了一次运行 ${added.runs[0]!.id}，${back}看「运行记录」。`,
    () => page.recorded(added.runs[0]!.id),
    true,
    { said: (value) => (value ? '有这一次运行' : '没有这一次运行'), hint },
  );

  // 换着看：离开的那次运行要断开，它的快照晚到了也不能盖掉现在的
  page.backend.hold(id);
  await page.choose(id);
  await page.choose(otherId);
  page.backend.release(id);
  await page.connected(otherId);
  await page.flow.page.settle();
  await expectCards(
    page,
    `在运行记录里先点 ${id}，没等它显示出来，又点回 ${otherId}。`,
    ['已完成', '正在执行', '正在执行', '等待中', '等待中', '等待中'],
    hint,
  );
  const expectDisconnected = (action: string, place: string) =>
    page.flow.expect(
      `${action}看连着哪些事件接口。`,
      () => Promise.resolve(page.backend.connected()),
      [],
      { said: listed, hint: place },
    );
  await page.choose(id);
  await expectDisconnected(`换成看 ${id}，它已经结束了。`, hint);

  const latest = at('runStore.ts openLatest');
  page.backend.hold('latest');
  await page.flow.clickButton('看最新的定义');
  await page.choose(otherId);
  await page.connected(otherId);
  page.backend.release('latest');
  await page.flow.page.settle();
  await expectCards(
    page,
    `点「看最新的定义」，没等它显示出来，又点了 ${otherId}。`,
    ['已完成', '正在执行', '正在执行', '等待中', '等待中', '等待中'],
    latest,
  );
  await page.flow.clickButton('看最新的定义');
  await expectDisconnected(`正在看 ${otherId}，它还没有结束。点「看最新的定义」。`, latest);

  // 等着重连的 1 秒里换看别的，到了时间不能又回来
  await page.choose(otherId);
  await page.connected(otherId);
  await page.refused(cutOther);
  await page.refused(() => page.choose(otherId), `/api/runs/${otherId}`);
  page.backend.down = false;
  await page.choose(id);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await page.flow.page.settle();
  const left = `看 ${otherId} 时断线了，再点它一次也没有连上。没等到 1 秒，换成看 ${id}，再等 1 秒多。`;
  await expectCards(
    page,
    left,
    ['已完成', '已完成', '已完成', '已完成', '已完成', '已跳过'],
    at('runStore.ts connect', 'runStore.ts openRun'),
  );
  await reconnecting(`${left}看页面右上角。`, false);
  same(
    `${left}看地址栏。`,
    await page.flow.page.run(() => location.search),
    `?run=${id}`,
    at('runStore.ts goTo'),
  );
});

onPage('只接收选中步骤的日志，最多留 200 行，不拖着卡片一起渲染', async (page) => {
  const run = recordedRun('做完');
  const hint = at('LogPanel.tsx LogPanel');
  const id = await watch(page, run, 5);
  const logs = () => page.backend.connected().filter((path) => path.includes('/log/'));
  const rows = () =>
    page.flow.page.run(() =>
      [...document.querySelectorAll('[aria-label="日志"] li')].map((item) => item.textContent),
    );
  const summary = (lines: string[]) => [`${lines.length} 行`, lines[0] ?? '', lines.at(-1) ?? ''];
  same('打开一次运行，还没有选中步骤。看连着哪些日志接口。', logs(), [], hint);
  page.backend.log(id, 'amount', ['第 1 行', '第 2 行']);
  await page.flow.clickNode('amount');
  await page.flow.expect('选中「核对金额」，它已经有 2 行日志。', rows, ['第 1 行', '第 2 行'], {
    said: listed,
    hint,
  });
  same('选中「核对金额」。看连着哪些日志接口。', logs(), [`/api/runs/${id}/log/amount`], hint);
  await page.flow.page.settle();
  await page.resetCounts();
  page.backend.log(
    id,
    'amount',
    Array.from({ length: 298 }, (_, index) => `第 ${index + 3} 行`),
  );
  await page.flow.expect(
    '「核对金额」的日志一共到了 300 行。',
    async () => summary(await rows()),
    ['200 行', '第 101 行', '第 300 行'],
    { said: listed, hint },
  );
  same(
    '来了 298 行日志，看哪些卡片重新渲染了。',
    Object.keys(await page.counts()),
    [],
    at('RunCard.tsx StepStatus', 'RunCard.tsx RunCard'),
  );
  page.backend.log(id, 'region', ['查地区']);
  await page.flow.clickNode('region');
  await page.flow.expect('换成选中「核对地区」。', rows, ['查地区'], { said: listed, hint });
  await page.flow.expect(
    '换成选中「核对地区」。看连着哪些日志接口。',
    () => Promise.resolve(logs()),
    [`/api/runs/${id}/log/region`],
    { said: listed, hint },
  );
});

onPage('看旧的运行用当时那一版定义，没画完的图发布不了', async (page) => {
  const run = recordedRun('做完');
  // 第 2 版去掉了「报销通知」，加了一个步骤
  const changed = {
    ...run.graph,
    nodes: [
      ...run.graph.nodes.filter((node) => node.id !== 'normal'),
      { id: 'extra', kind: 'policy', position: { x: 0, y: 420 }, params: { documentId: 'new' } },
    ],
    edges: run.graph.edges.filter((edge) => edge.target !== 'normal'),
  };
  page.backend.versions.push(run.graph, changed);
  page.backend.save(run, run.events.length);
  await page.visit();
  const drawn = async () => (await page.flow.nodes()).map((node) => node.id).toSorted();
  const now = ['amount', 'branch', 'extra', 'over', 'policy', 'region'];
  await page.flow.expect('打开页面，没有选运行。最新的是第 2 版。', drawn, now, { said: listed });
  await page.visit(run.runs[0]!.id);
  await page.flow.expect(
    '打开用第 1 版定义跑的运行。',
    drawn,
    ['amount', 'branch', 'normal', 'over', 'policy', 'region'],
    { said: listed, hint: at('runStore.ts openRun') },
  );
  await expectCards(
    page,
    '打开用第 1 版定义跑的运行。',
    ['已完成', '已完成', '已完成', '已完成', '已完成', '已跳过'],
    at('runStore.ts openRun'),
  );

  await page.flow.clickButton('运行');
  await page.flow.expect(
    '画布上是第 1 版的运行，最新发布的是第 2 版。点「运行」。',
    () => Promise.resolve(page.backend.started.map((version) => `用第 ${version} 版`)),
    ['用第 2 版'],
    { said: listed, hint: at('runStore.ts start') },
  );
  await page.address('?run=run_gone');
  const gone = '地址里的运行，服务端没有（404）。';
  await page.flow.expect(gone, drawn, now, { said: listed, hint: at('runStore.ts openRun') });
  await page.flow.expect(gone, () => page.summary(), '第 2 版定义', {
    hint: at('runStore.ts openRun'),
  });

  const lost = recordedRun('失败');
  const lostId = lost.runs[0]!.id;
  page.backend.save(lost, 3);
  await page.address(`?run=${lostId}`);
  await page.connected(lostId);
  await page.requested(() => page.backend.lose(lostId), `GET /api/runs/${lostId}`);
  await page.flow.expect(
    `正在看 ${lostId}，它还没有结束。服务重启，这次运行没有了，再去取回答 404。看「运行记录」。`,
    () => page.recorded(lostId),
    false,
    {
      said: (value) => (value ? `还列着 ${lostId}` : `不再列着 ${lostId}`),
      hint: at('runStore.ts openRun'),
    },
  );
  await page.flow.expect(
    `${lostId} 没有了，改看最新的定义。看页面右上角。`,
    () => page.summary(),
    '第 2 版定义',
    { hint: at('runStore.ts openLatest') },
  );

  const hint = at('server/runs.ts publish');
  const { table } = await bench();
  const refuse = (text: string) => {
    try {
      table.runs.publish('judge', text);
      return ['发布了'];
    } catch (error) {
      return [...((error as { problems?: string[] }).problems ?? [`抛出了 ${String(error)}`])];
    }
  };
  const draft = graphOf({ start: 'policy', amount: 'amount', alone: 'amount', end: 'draft' }, [
    'start.citation > amount.citation',
  ]);
  // 课文没有规定先列哪一处，排好再比
  same(
    '发布一张没画完的图：一个「核对金额」没有接「制度条款」，「起草通知」没有接「核对结论」。',
    refuse(JSON.stringify(draft)).toSorted(),
    ['alone：「制度条款」没有接线', 'end：「核对结论」没有接线'].toSorted(),
    hint,
  );
  const dangling = {
    ...draft,
    edges: [
      ...draft.edges,
      { ...draft.edges[0]!, id: 'link-9', source: 'gone', target: 'end', targetHandle: 'decision' },
    ],
  };
  const reasons = refuse(JSON.stringify(dangling));
  same(
    '发布一张连线接到不存在的步骤上的图。',
    reasons.length > 0 && !reasons[0]!.startsWith('发布了') && !reasons[0]!.startsWith('抛出了')
      ? '拒绝，说明了原因'
      : listed(reasons),
    '拒绝，说明了原因',
    hint,
  );
  const good = table.runs.publish('judge', JSON.stringify(sampleFlow));
  same('发布 5.10 的样例流程，这是第一次发布成功。', good.version, 1, hint);
});
