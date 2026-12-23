import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, configure, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, test, vi } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import type * as RequestCacheModule from '../solution/src/request-cache.ts';
import type { RequestCache } from '../solution/src/request-cache.ts';
import type * as ApiModule from '../solution/src/session-api.ts';
import type { AccountId } from '../solution/src/session-api.ts';
import type * as PreferencesModule from '../solution/src/view-preferences.ts';
import { createFakeApi } from './fake-api.ts';
import type { Call, FakeApi } from './fake-api.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const load = (name: string): Promise<unknown> => import(join(target, 'src', name));

const { App } = (await load('App.tsx')) as typeof AppModule;
const { createRequestCache, useRequest } = (await load(
  'request-cache.ts',
)) as typeof RequestCacheModule;
const { UnknownResultError } = (await load('session-api.ts')) as typeof ApiModule;
const { loadFilter, preferenceKey, saveFilter } = (await load(
  'view-preferences.ts',
)) as typeof PreferencesModule;

const hotel = '差旅住宿上限核对';
const draft = '成都差旅通知草稿';
const policy = '差旅制度原文留档';
const timeout = () => new UnknownResultError('等待响应超时');

// Testing Library 找不到元素时会附上整页 HTML，换成简短的说明
configure({
  getElementError: (message) =>
    new Error(`在页面上找元素\n期望：正好找到一个\n实际：${message?.split('\n')[0] ?? ''}`),
});

/** 把地址换成 search，不通知页面。相当于在地址栏输入以后重新打开 */
const goto = (search: string) => window.history.replaceState(null, '', `/${search}`);

function reset() {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  goto('');
}
beforeEach(reset);
afterEach(reset);

let lookAt = '';

interface Aspect {
  title: string;
  file: string;
  run: () => void | Promise<void>;
}

/** 一条要求里的一个侧面。file 是要改的文件，写进失败说明 */
const aspect = (title: string, file: string, run: Aspect['run']): Aspect => ({ title, file, run });

/** 每个侧面都从干净的页面开始，全部跑完再一起报告，说明里写清是哪几个侧面没满足 */
function requirement(name: string, ...aspects: Aspect[]) {
  test(name, { timeout: 30_000 }, async () => {
    const problems = new Map<string, string>();
    for (const { title, file, run } of aspects) {
      lookAt = file;
      vi.useFakeTimers();
      try {
        await run();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const reason = message.includes('期望：')
          ? message
          : `运行到一半抛错（看 ${file}）\n期望：不抛错\n实际：抛出「${message.split('\n')[0]}」`;
        // 几个侧面卡在同一处时只说一次
        const [issue = ''] = reason.split('（看');
        const label = aspects.length > 1 ? `「${title}」没有满足：` : '';
        if (!problems.has(issue)) problems.set(issue, label + reason);
      }
      reset();
    }
    const [first, ...others] = problems.values();
    if (first === undefined) return;
    // 第一处分成说明、期望、实际三段，其余的各写一行
    const more = others.map((problem) => `另外，${problem.replaceAll('\n', '；')}`);
    throw new Error([first, ...more].join('\n'));
  });
}

function check(ok: boolean, issue: string, expected: string, actual: string) {
  if (!ok) throw new Error(`${issue}（看 ${lookAt}）\n期望：${expected}\n实际：${actual}`);
}

function same(actual: string | number | undefined, expected: string | number, issue: string) {
  const shown = typeof actual === 'object' ? JSON.stringify(actual) : String(actual ?? '');
  check(actual === expected, issue, String(expected), shown || '没有');
}

/** 推进时间，并等页面更新完 */
const pass = (ms = 30) => act(() => vi.advanceTimersByTimeAsync(ms));

// ---- 请求缓存 ----

function Reader({ cache, id, api }: { cache: RequestCache; id: string; api: FakeApi }) {
  const { data, error, fetching } = useRequest(cache, ['detail', id], () =>
    api.api.detail('reviewer', id),
  );
  const parts = [data?.messages[0] ?? '没有数据', fetching && '请求中', Boolean(error) && '有错误'];
  return <output>{parts.filter(Boolean).join('，')}</output>;
}

const outputs = () => screen.queryAllByRole('status').map((element) => element.textContent);
const message = (id: string) => `reviewer 的消息 ${id}`;

function mount(element: ReactElement) {
  const view = render(element);
  return { ...view, leave: () => view.unmount() };
}

const dedupe = aspect('去重', 'src/request-cache.ts', async () => {
  const api = createFakeApi();
  const cache = createRequestCache();
  const two = (extra: boolean) => (
    <>
      <Reader cache={cache} id="01" api={api} />
      <Reader cache={cache} id="01" api={api} />
      {extra && <Reader cache={cache} id="01" api={api} />}
    </>
  );
  api.hold('detail');
  const view = render(two(false));
  await pass();
  view.rerender(two(true));
  await pass();
  same(api.of('detail').length, 1, '三个组件先后用到同一个键，第一次请求还没有回来');
  api.last('detail').respond();
  await pass();
  same(
    outputs().join('；'),
    [message('01'), message('01'), message('01')].join('；'),
    '请求回来后看三个组件显示的内容',
  );
});

const lateKey = aspect('换键', 'src/request-cache.ts', async () => {
  const api = createFakeApi();
  const cache = createRequestCache({ staleTime: 60_000 });
  api.hold('detail', 2);
  const view = render(<Reader cache={cache} id="01" api={api} />);
  await pass();
  view.rerender(<Reader cache={cache} id="02" api={api} />);
  await pass();
  same(outputs()[0], '没有数据，请求中', '换到 02，它的数据还没有读过');
  const [first, second] = api.of('detail');
  check(Boolean(second), '换到 02 以后看发出的请求', '02 也发出一次请求', '没有发出');
  second!.respond();
  await pass();
  first!.respond();
  await pass();
  same(outputs()[0], message('02'), '02 先回来，01 后回来');
  view.rerender(<Reader cache={cache} id="01" api={api} />);
  same(outputs()[0], message('01'), '再换回 01，它的响应已经回来过');
});

const stale = aspect('过期', 'src/request-cache.ts', async () => {
  const api = createFakeApi();
  const cache = createRequestCache({ staleTime: 1000 });
  const reader = <Reader cache={cache} id="01" api={api} />;
  mount(reader).leave();
  const first = mount(reader);
  await pass();
  first.leave();
  const count = api.of('detail').length;
  const second = mount(reader);
  same(outputs()[0], message('01'), '读到数据后离开，不到 1 秒又回来');
  await pass();
  same(api.of('detail').length, count, '过期时间是 1 秒，不到 1 秒又回来后的请求次数');
  second.leave();
  await pass(1500);
  api.hold('detail');
  mount(reader);
  await pass();
  same(outputs()[0], `${message('01')}，请求中`, '超过 1 秒再回来，新的响应还没到');
  api.last('detail').respond({ messages: ['新的消息'] });
  await pass();
  same(outputs()[0], '新的消息', '后台请求回来以后');
});

const failedRefresh = aspect('后台更新失败', 'src/request-cache.ts', async () => {
  const api = createFakeApi();
  const cache = createRequestCache();
  const reader = <Reader cache={cache} id="01" api={api} />;
  const first = mount(reader);
  await pass();
  first.leave();
  api.hold('detail');
  const second = mount(reader);
  await pass();
  api.last('detail').fail(new Error('读取失败'));
  await pass();
  same(outputs()[0], `${message('01')}，有错误`, '已经有数据，后台更新失败');
  second.leave();
  mount(reader);
  await pass();
  same(outputs()[0], message('01'), '失败以后再次使用，这次请求成功');
});

const invalidate = aspect('失效', 'src/request-cache.ts', async () => {
  const api = createFakeApi();
  const cache = createRequestCache({ staleTime: 60_000 });
  const readers = (ids: string[]) =>
    ids.map((id) => <Reader key={id} cache={cache} id={id} api={api} />);
  const view = render(<>{readers(['01', '02'])}</>);
  await pass();
  view.rerender(<>{readers(['01'])}</>);
  const sent = () =>
    api
      .of('detail')
      .map((call) => call.id)
      .join('、');
  act(() => cache.invalidate(['detail']));
  await pass();
  same(sent(), '01、02、01', '01 正在页面上、02 已经离开，让 detail 开头的键失效');
  view.rerender(<>{readers(['01', '02'])}</>);
  await pass();
  same(sent(), '01、02、01、02', '再次用到 02');
  act(() => cache.invalidate(['detail', '02']));
  await pass();
  same(sent(), '01、02、01、02、02', '只让 02 的键失效');
  act(() => cache.invalidate(['detail', '0']));
  await pass();
  same(sent(), '01、02、01、02、02', '让键 ["detail","0"] 失效，它和 01、02 都不是同一个键');
});

const lateRun = aspect('失效和清空', 'src/request-cache.ts', async () => {
  const api = createFakeApi();
  const cache = createRequestCache({ staleTime: 60_000 });
  const reader = <Reader cache={cache} id="01" api={api} />;
  api.hold('detail', 2);
  const view = mount(reader);
  await pass();
  act(() => cache.invalidate(['detail']));
  await pass();
  const [before, after] = api.of('detail');
  check(Boolean(after), '请求还没有回来时让这个键失效', '重新发一次请求', '没有重新请求');
  after!.respond({ messages: ['失效以后读到的'] });
  await pass();
  before!.respond({ messages: ['失效以前读到的'] });
  await pass();
  same(outputs()[0], '失效以后读到的', '失效以前的响应最后才到');

  api.hold('detail');
  act(() => cache.invalidate(['detail']));
  await pass();
  act(() => cache.clear());
  view.leave();
  api.last('detail').respond({ messages: ['清空以前读到的'] });
  await pass();
  api.hold('detail');
  mount(reader);
  same(outputs()[0]?.split('，')[0], '没有数据', '清空以后，之前的响应才到，再次使用这个键');
});

const keep = aspect('保留时间', 'src/request-cache.ts', async () => {
  const api = createFakeApi();
  const cache = createRequestCache({ staleTime: 60_000, keepTime: 5000 });
  const reader = <Reader cache={cache} id="01" api={api} />;
  const first = mount(reader);
  await pass();
  first.leave();
  await pass(3000);
  const second = mount(reader);
  same(outputs()[0], message('01'), '保留时间是 5 秒，离开 3 秒后回来');
  await pass(8000);
  second.rerender(<Reader cache={cache} id="01" api={api} />);
  same(outputs()[0], message('01'), '一直在使用，过了 8 秒');
  second.leave();
  await pass(6000);
  api.hold('detail');
  mount(reader);
  same(outputs()[0]?.split('，')[0], '没有数据', '离开 6 秒后再回来');
});

// ---- 会话列表 ----

type Implementation = 'handwritten' | 'query';

async function open(implementation: Implementation, api = createFakeApi()) {
  const view = render(<App api={api.api} initialImplementation={implementation} />);
  await pass();
  return { ...view, api };
}

const row = (title: string) => screen.queryByRole('listitem', { name: title });

/** 一行现在的样子：状态 / 按钮 */
function look(title: string): string {
  const item = row(title);
  if (!item) return '不在列表里';
  const text = item.textContent ?? '';
  const badge = ['已归档', '进行中'].find((label) => text.includes(label));
  const buttons = within(item).getAllByRole('button');
  return `${badge} / ${buttons.at(-1)?.textContent}`;
}

function press(title: string, action: '归档' | '恢复') {
  const item = row(title);
  check(Boolean(item), `要在「${title}」这一行点${action}`, '列表里有这一行', '没有找到');
  const button = within(item!).queryByRole('button', { name: action });
  check(Boolean(button), `在「${title}」这一行找「${action}」按钮`, '有这个按钮', look(title));
  fireEvent.click(button!);
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const alerts = () => screen.queryAllByRole('alert').map((element) => element.textContent);
const noAlerts = (issue: string) =>
  check(alerts().length === 0, issue, '没有失败提示', alerts().join('；'));

async function changeAccount(account: AccountId) {
  fireEvent.change(screen.getByRole('combobox', { name: '演示账号' }), {
    target: { value: account },
  });
  await pass();
}

const sessionCache = 'src/session-cache.ts';

const switchBack = aspect('切回来', sessionCache, async () => {
  const { api } = await open('handwritten');
  same(look(hotel), '进行中 / 归档', '打开页面并读到列表');
  await changeAccount('coordinator');
  await changeAccount('reviewer');
  same(api.of('list', 'reviewer').length, 1, '从林晓切到周宁再切回来，林晓的列表请求次数');
  same(look(hotel), '进行中 / 归档', '切回林晓');
  api.hold('list');
  click('刷新列表');
  await pass();
  same(look(hotel), '进行中 / 归档', '正在刷新时');
  api.last('list').fail(new Error('列表请求失败'));
  await pass();
  same(look(hotel), '进行中 / 归档', '刷新失败以后');
  same(alerts().length, 1, '刷新失败以后页面上的提示条数');
});

const revision = aspect('比较版本', sessionCache, async () => {
  const { api } = await open('handwritten');
  api.hold('list');
  click('刷新列表');
  await pass();
  press(hotel, '归档');
  await pass();
  same(look(hotel), '已归档 / 恢复', '刷新还没有回来，归档已经确认');
  api.last('list').respond();
  await pass();
  same(look(hotel), '已归档 / 恢复', '归档之前取的快照最后才到');

  api.hold('list', 2);
  click('刷新列表');
  await pass();
  api.execute('reviewer', { id: '02', archived: true });
  click('刷新列表');
  await pass();
  const [older, newer] = api.of('list').slice(-2);
  newer!.respond();
  await pass();
  older!.fail(new Error('列表请求失败'));
  await pass();
  same(look(draft), '已归档 / 恢复', '连续刷新两次，后一次先成功，前一次后失败');
  noAlerts('后一次刷新已经成功，前一次的失败不再提示');
});

/** 两行同时归档，数据源先执行第一行，但是第二行的响应先到。返回还没有回来的读取 */
async function respondInReverse(implementation: Implementation) {
  const { api } = await open(implementation);
  api.hold('write', 2);
  press(hotel, '归档');
  press(draft, '归档');
  await pass();
  const responses = ['01', '02'].map((id) => api.execute('reviewer', { id, archived: true }));
  api.hold('list', 99);
  for (const index of [1, 0]) {
    api.of('write')[index]!.respond(responses[index]);
    await pass();
  }
  return api;
}

const reversedWrites = aspect('写入响应反着到', sessionCache, async () => {
  await respondInReverse('handwritten');
  same(look(hotel), '已归档 / 恢复', '两行同时归档，第二行的响应先到，看第一行');
  same(look(draft), '已归档 / 恢复', '两行同时归档，第二行的响应先到，看第二行');
});

const onlyMine = aspect('切走以后', sessionCache, async () => {
  const { api } = await open('handwritten');
  api.hold('write');
  press(hotel, '归档');
  await pass();
  await changeAccount('coordinator');
  same(look('区域走访安排'), '进行中 / 归档', '林晓的 01 正在归档，切到周宁看他的 01');
  same(look(hotel), '不在列表里', '切到周宁后找林晓的会话');
  api.last('write').fail(new Error('拒绝'));
  await pass();
  noAlerts('林晓的归档被拒绝时，正在看周宁的列表');
  await changeAccount('reviewer');
  same(look(hotel), '进行中 / 归档', '切回林晓，看被拒绝的那一行');
  same(alerts().length, 1, '切回林晓后的提示条数');
});

const optimistic = aspect('立即更新', sessionCache, async () => {
  const { api } = await open('handwritten');
  api.hold('write', 2);
  press(hotel, '归档');
  press(policy, '恢复');
  await pass();
  same(look(hotel), '已归档 / 待确认', '点归档，响应还没有回来');
  same(look(policy), '进行中 / 待确认', '点恢复，响应还没有回来');
  click('进行中');
  same(look(hotel), '不在列表里', '归档待确认时只看「进行中」');
  same(look(policy), '进行中 / 待确认', '恢复待确认时只看「进行中」');
  click('全部');
  for (const call of api.of('write')) call.respond();
  await pass();
  same(look(hotel), '已归档 / 恢复', '归档确认以后');
  same(look(policy), '进行中 / 归档', '恢复确认以后');
});

/** 01 被拒绝时，02 已经成功 */
async function rejectOneOfTwo(implementation: Implementation) {
  const { api } = await open(implementation);
  api.hold('write', 2);
  press(hotel, '归档');
  press(draft, '归档');
  await pass();
  const [first, second] = api.of('write');
  second!.respond();
  await pass();
  first!.fail(new Error('拒绝'));
  await pass(3000);
  same(look(hotel), '进行中 / 归档', '两行同时归档，第二行先成功，第一行被拒绝，看第一行');
  same(look(draft), '已归档 / 恢复', '两行同时归档，第二行先成功，第一行被拒绝，看第二行');
  same(alerts().length, 1, '一行被拒绝以后的提示条数');
  return api;
}

const rejectOne = aspect('只撤销该行', sessionCache, async () => {
  const api = await rejectOneOfTwo('handwritten');
  press(hotel, '归档');
  await pass();
  same(look(hotel), '已归档 / 恢复', '被拒绝以后再归档一次，这次成功');
  noAlerts('再次归档成功以后');
  same(api.of('write').length, 3, '两行各写一次，第一行又重试一次，写入请求总数');
});

const lost = aspect('核对', sessionCache, async () => {
  const { api } = await open('handwritten');
  // 执行了，只是响应丢了
  api.hold('write');
  press(hotel, '归档');
  await pass();
  api.execute('reviewer', { id: '01', archived: true });
  api.hold('list');
  api.last('write').fail(timeout());
  await pass();
  same(look(hotel), '已归档 / 待确认', '归档没有等到响应，正在重新读取列表');
  noAlerts('还不知道结果，页面上的失败提示');
  same(api.of('list').length, 2, '没有等到响应以后，读取列表的总次数');
  api.last('list').respond();
  await pass();
  same(look(hotel), '已归档 / 恢复', '重新读到的列表里，这一行已经归档');
  noAlerts('核对以后发现已经生效');

  // 没有执行
  api.hold('write');
  press(draft, '归档');
  await pass();
  api.last('write').fail(timeout());
  await pass();
  same(look(draft), '进行中 / 归档', '重新读到的列表里，这一行仍是进行中');
  same(alerts().length, 1, '核对以后发现没有生效，提示的条数');
});

const lostAgain = aspect('核对也失败', sessionCache, async () => {
  const { api } = await open('handwritten');
  api.hold('list', 2);
  click('刷新列表');
  await pass();
  const beforeWrite = api.last('list');
  api.hold('write');
  press(hotel, '归档');
  await pass();
  api.execute('reviewer', { id: '01', archived: true });
  api.last('write').fail(timeout());
  await pass();
  check(
    api.last('list') !== beforeWrite,
    '归档没有等到响应，而写入之前已经有一次刷新在路上',
    '另外发一次读取，写入之前开始的那次说明不了结果',
    '没有发新的读取',
  );
  beforeWrite.respond();
  await pass();
  same(look(hotel), '已归档 / 待确认', '写入之前开始的刷新带着旧数据回来');
  api.last('list').fail(new Error('列表请求失败'));
  await pass();
  same(look(hotel), '已归档 / 待确认', '核对用的读取也失败了，仍然不知道结果');
  click('刷新列表');
  await pass();
  same(look(hotel), '已归档 / 恢复', '再刷新一次，读到这一行已经归档');
  noAlerts('最后确认已经生效');
});

const once = aspect('不重复发送', sessionCache, async () => {
  const { api } = await open('handwritten');
  api.hold('write');
  const button = within(row(hotel)!).getByRole('button', { name: '归档' });
  act(() => {
    button.click();
    button.click();
  });
  await pass();
  same(api.of('write').length, 1, '页面还没有重新渲染时，连续点两次归档');
  api.last('write').respond();
  await pass();
  same(look(hotel), '已归档 / 恢复', '第一次归档确认以后');
});

// ---- TanStack Query ----

const querySessions = 'src/query-sessions.ts';
const detailText = () =>
  screen.queryByRole('region', { name: '会话详情' })?.textContent ?? '没有详情';

const keys = aspect('查询键', querySessions, async () => {
  const { api } = await open('query');
  same(look(hotel), '进行中 / 归档', '用 TanStack Query 打开页面并读到列表');
  click(hotel);
  await pass();
  check(
    detailText().includes('reviewer 的消息 01'),
    '打开林晓的 01',
    'reviewer 的消息 01',
    detailText(),
  );
  same(api.of('detail').length, 1, '详情的标题和消息两个组件都取这份数据，请求次数');
  click(draft);
  await pass();
  check(
    detailText().includes('reviewer 的消息 02'),
    '再打开 02',
    'reviewer 的消息 02',
    detailText(),
  );
  api.hold('list');
  await changeAccount('coordinator');
  same(look(hotel), '不在列表里', '切到周宁，他的列表还没有回来');
  api.last('list').respond();
  await pass();
  click('区域走访安排');
  await pass();
  check(
    detailText().includes('coordinator 的消息 01'),
    '打开周宁的 01',
    'coordinator 的消息 01',
    detailText(),
  );
  await changeAccount('reviewer');
  same(look(hotel), '进行中 / 归档', '切回林晓');
  same(api.of('list', 'reviewer').length, 1, '30 秒内切回林晓，他的列表请求次数');
});

const refresh = aspect('后台刷新', querySessions, async () => {
  const { api } = await open('query');
  api.hold('write');
  press(hotel, '归档');
  await pass();
  same(look(hotel), '已归档 / 待确认', '点归档，响应还没有回来');
  click('刷新列表');
  await pass();
  same(api.of('list').length, 2, '归档待确认时刷新，读取列表的总次数');
  same(look(hotel), '已归档 / 待确认', '归档待确认时，刷新回来的列表里它仍是进行中');
  api.hold('list', 2);
  click('刷新列表');
  await pass();
  const reading = api.last('list');
  api.last('write').respond();
  await pass();
  reading.respond();
  await pass();
  same(look(hotel).split(' / ')[0], '已归档', '归档确认以后，之前的刷新带着旧快照回来');
  if (api.last('list') !== reading) api.last('list').respond();
  await pass();
  same(look(hotel), '已归档 / 恢复', '所有请求都结束以后');
});

const noRetry = aspect('被拒绝', querySessions, async () => {
  const api = await rejectOneOfTwo('query');
  same(api.of('write').length, 2, '数据源明确拒绝以后，写入请求总数');
});

const sameKey = aspect('同一个幂等键', querySessions, async () => {
  const { api } = await open('query');
  api.hold('write', 2);
  press(hotel, '归档');
  await pass();
  api.last('write').fail(timeout());
  await pass();
  same(look(hotel), '已归档 / 待确认', '第一次没有等到响应');
  noAlerts('第一次没有等到响应，还会重试');
  await pass(3000);
  const [first, second] = api.of('write');
  check(Boolean(second), '没有等到响应，3 秒以后', '自动重试一次', '没有重试');
  check(
    Boolean(first!.request?.key) && first!.request?.key === second!.request?.key,
    '比较第一次和重试带的幂等键',
    '两次都带着同一个幂等键',
    `第一次${first!.request?.key ? '有' : '没有'}，重试${second!.request?.key ? '有' : '没有'}，${first!.request?.key === second!.request?.key ? '相同' : '不同'}`,
  );
  second!.respond();
  await pass();
  same(look(hotel), '已归档 / 恢复', '重试成功以后');
  press(draft, '归档');
  await pass();
  check(
    api.last('write').request?.key !== first!.request?.key,
    '再归档另一行，看它的幂等键',
    '一个新的键',
    '和上一次操作相同',
  );
});

const reversedInQuery = aspect('写入响应反着到', querySessions, async () => {
  const api = await respondInReverse('query');
  // 写入以后的读取全部失败，页面上只剩写入响应带回来的快照
  for (let failed = 1; failed < api.of('list').length && failed < 20; failed += 1) {
    api.of('list')[failed]!.fail(new Error('列表请求失败'));
    await pass(1000);
  }
  const badge = (title: string) => look(title).split(' / ')[0];
  same(badge(hotel), '已归档', '两行的响应反着到，之后没有再读到列表，看第一行');
  same(badge(draft), '已归档', '两行的响应反着到，之后没有再读到列表，看第二行');
});

const onceInQuery = aspect('不重复发送', querySessions, async () => {
  const { api } = await open('query');
  api.hold('write');
  const button = within(row(hotel)!).getByRole('button', { name: '归档' });
  act(() => {
    button.click();
    button.click();
  });
  await pass();
  same(api.of('write').length, 1, '页面还没有重新渲染时，连续点两次归档');
});

/** 每次写入都等不到响应，直到页面不再重试 */
async function neverRespond(api: FakeApi) {
  let failed = 0;
  while (api.of('write').length > failed && failed < 8) {
    api.of('write')[failed]!.fail(timeout());
    failed += 1;
    await pass(5000);
  }
}

const exhausted = aspect('重试用完', querySessions, async () => {
  const first = await open('query');
  first.api.hold('write', 9);
  press(hotel, '归档');
  await pass();
  first.api.execute('reviewer', { id: '01', archived: true });
  first.api.hold('list');
  await neverRespond(first.api);
  same(look(hotel), '已归档 / 待确认', '重试已经用完，正在重新读取列表');
  noAlerts('重试已经用完，还没有重新读到列表');
  first.api.last('list').respond(first.api.lists.reviewer);
  await pass();
  same(look(hotel), '已归档 / 恢复', '其实已经执行，但是每次都没有等到响应');
  noAlerts('重新读到的列表里已经归档');
  first.unmount();

  const second = await open('query');
  second.api.hold('write', 9);
  press(hotel, '归档');
  await pass();
  await neverRespond(second.api);
  same(look(hotel), '进行中 / 归档', '一次也没有执行，每次都没有等到响应');
  same(alerts().length, 1, '重新读到的列表里没有归档，提示的条数');
});

const scope = aspect('失效范围', querySessions, async () => {
  const { api } = await open('query');
  await changeAccount('coordinator');
  await changeAccount('reviewer');
  click(hotel);
  await pass();
  press(hotel, '归档');
  await pass();
  await pass();
  same(api.of('list', 'reviewer').length, 2, '归档确认以后，林晓的列表读取总次数');
  same(api.of('detail', 'reviewer').length, 2, '归档确认以后，打开着的详情读取总次数');
  check(detailText().includes('已归档'), '归档确认以后看详情', '详情显示已归档', detailText());
  await changeAccount('coordinator');
  same(api.of('list', 'coordinator').length, 1, '林晓归档以后切到周宁，周宁的列表读取总次数');
});

const checkReading = (api: FakeApi) =>
  same(api.of('detail').length, 1, '打开 01，看发出的详情请求次数');

const firstDetail = aspect('详情还没读到时归档', querySessions, async () => {
  const { api } = await open('query');
  api.hold('detail');
  click(hotel);
  await pass();
  checkReading(api);
  press(hotel, '归档');
  await pass();
  api.of('detail')[0]!.respond();
  await pass();
  check(
    detailText().includes('已归档'),
    '详情第一次读取还没有回来就归档了，归档以前的响应最后才到',
    '详情显示已归档',
    detailText(),
  );
});

const cancelReads = aspect('取消读取', querySessions, async () => {
  const { api } = await open('query');
  const outcome = (call: Call) => (call.cancelled ? '取消了' : '没有取消');
  api.hold('detail');
  click(hotel);
  await pass();
  checkReading(api);
  const reading = api.last('detail');
  click(draft);
  await pass();
  same(outcome(reading), '取消了', '01 的详情还在读取时打开 02，看 01 的请求');
  api.hold('list');
  click('刷新列表');
  await pass();
  const before = api.last('list');
  api.hold('list');
  await changeAccount('coordinator');
  same(outcome(before), '取消了', '林晓的列表还在读取时切到周宁，看林晓的请求');
});

const signOut = aspect('退出登录', querySessions, async () => {
  const { api } = await open('query');
  api.hold('write');
  press(hotel, '归档');
  await pass();
  api.hold('list', 9);
  click('退出后重新登录');
  await pass();
  same(look(hotel), '不在列表里', '退出后重新登录，新的列表还没有回来');
  api.last('write').respond();
  await pass();
  same(look(hotel), '不在列表里', '退出以前的归档响应现在才到，新的列表还没有回来');
  for (const call of api.of('list').slice(1)) call.respond(api.lists.reviewer);
  await pass();
  for (const call of api.of('list').slice(1)) call.respond(api.lists.reviewer);
  await pass();
  same(look(hotel), '已归档 / 恢复', '新的列表回来以后');
  noAlerts('重新登录以后不提示退出以前的操作');
});

// ---- 筛选偏好 ----

const preferences = 'src/view-preferences.ts';
const pressedFilter = () =>
  within(screen.getByRole('group', { name: '会话筛选' }))
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-pressed') === 'true')
    .map((button) => button.textContent)
    .join('、');

function attempt<T>(issue: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${issue}（看 ${lookAt}）\n期望：不抛错\n实际：抛出「${reason}」`, {
      cause: error,
    });
  }
}

const remember = aspect('偏好', preferences, async () => {
  const { api, unmount } = await open('handwritten');
  click('已归档');
  await changeAccount('coordinator');
  same(pressedFilter(), '全部', '林晓选了「已归档」，切到还没有选过的周宁');
  click('进行中');
  unmount();
  goto('');
  await open('handwritten', api);
  same(pressedFilter(), '已归档', '重新打开页面，看林晓的筛选');
  same(look(hotel), '不在列表里', '重新打开页面，进行中的会话');
  await changeAccount('coordinator');
  same(pressedFilter(), '进行中', '重新打开页面，切到周宁');
  const values = Object.keys(localStorage).map((key) => localStorage.getItem(key));
  same(values.sort().join('、'), '"active"、"archived"', '浏览器存储里保存的全部内容');
});

const broken = aspect('偏好读写出错', preferences, async () => {
  attempt('保存「已归档」', () => saveFilter('reviewer', 'archived'));
  same(loadFilter('reviewer'), 'archived', '读回刚保存的筛选');
  for (const bad of ['{', '{"filter":"active"}', '"unknown"', 'null']) {
    localStorage.setItem(preferenceKey('reviewer'), bad);
    const issue = `存储里的内容是 ${bad}`;
    same(
      attempt(issue, () => loadFilter('reviewer')),
      'all',
      issue,
    );
  }
  const refuse = () => {
    throw new Error('浏览器不允许访问存储');
  };
  const getter = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse);
  const setter = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse);
  attempt('浏览器不允许访问存储时读取', () => loadFilter('reviewer'));
  attempt('浏览器不允许访问存储时保存', () => saveFilter('reviewer', 'archived'));
  getter.mockClear();
  setter.mockClear();
  await open('handwritten');
  same(pressedFilter(), '全部', '浏览器不允许访问存储时打开页面');
  click('已归档');
  same(pressedFilter(), '已归档', '浏览器不允许访问存储时切换筛选');
  check(
    getter.mock.calls.length > 0 && setter.mock.calls.length > 0,
    '打开页面并切换筛选',
    '页面读过、也写过浏览器存储',
    `读了 ${getter.mock.calls.length} 次，写了 ${setter.mock.calls.length} 次`,
  );
});

// ---- 地址栏 ----

const viewInUrl = 'src/view-in-url.ts';
const address = () => window.location.search || '（没有参数）';

const inAddress = aspect('写进地址', viewInUrl, async () => {
  goto('?lang=zh');
  await open('handwritten');
  click(hotel);
  await pass();
  same(address(), '?lang=zh&session=01', '地址里原来有 lang=zh，打开 01');
  const before = window.history.length;
  click(draft);
  await pass();
  same(address(), '?lang=zh&session=02', '再打开 02');
  same(window.history.length - before, 1, '再打开 02，浏览历史增加的条数');
  click('已归档');
  await pass();
  same(address(), '?lang=zh&session=02&filter=archived', '再选「已归档」');
  // 后退：浏览器先换地址，再发出 popstate
  goto('?lang=zh&session=01');
  act(() => void window.dispatchEvent(new PopStateEvent('popstate')));
  await pass();
  check(detailText().includes(message('01')), '后退到 01', message('01'), detailText());
  same(pressedFilter(), '已归档', '后退到没有写筛选的地址，用上次保存的筛选');
  await changeAccount('coordinator');
  same(address(), '?lang=zh', '换成周宁以后');
  same(detailText(), '没有详情', '换成周宁以后，看详情');
});

const fromAddress = aspect('从地址恢复', viewInUrl, async () => {
  saveFilter('reviewer', 'active');
  goto('?session=02&filter=archived');
  const { unmount } = await open('handwritten');
  same(pressedFilter(), '已归档', '上次选的是「进行中」，打开写着 filter=archived 的链接');
  check(
    detailText().includes(message('02')),
    '打开写着 session=02 的链接',
    message('02'),
    detailText(),
  );
  unmount();
  goto('?filter=oops');
  await open('handwritten');
  same(pressedFilter(), '进行中', '上次选的是「进行中」，链接里的筛选写坏了');
});

// ---- 要求 ----

requirement('同一个键被几处同时使用时，只发一次请求，结果一起更新', dedupe);
requirement('换键、失效或清空以后，之前的请求晚到也不会写进来', lateKey, lateRun);
requirement(
  '没过期直接用缓存；过期后先显示旧数据再更新，更新失败也不丢旧数据',
  stale,
  failedRefresh,
);
requirement('失效时正在使用的立即重新请求，没有组件使用的超过保留时间就删除', invalidate, keep);
requirement('切换账号后只显示当前账号的会话和提示，切回来直接显示它的列表', switchBack, onlyMine);
requirement('晚到的旧快照不能覆盖已确认的较新快照', revision, reversedWrites);
requirement(
  '归档和恢复立即更新，同一行不重复发送，被拒绝时只撤销该行',
  optimistic,
  once,
  rejectOne,
);
requirement('没有等到响应时保留目标状态，重新读到列表后再决定', lost, lostAgain);
requirement(
  '查询键分开账号和会话，不用的读取会取消，写入后重新读取这个账号的数据',
  keys,
  cancelReads,
  scope,
  firstDetail,
);
requirement(
  '后台刷新不会冲掉待确认的目标状态，被拒绝的写入只撤销该行且不重试',
  refresh,
  reversedInQuery,
  onceInQuery,
  noRetry,
);
requirement('没有等到响应时用同一个幂等键重试，重试用完以重新读到的列表为准', sameKey, exhausted);
requirement('退出登录后清掉数据，晚到的响应不再写入', signOut);
requirement(
  '正在看的会话和筛选写在地址里，筛选偏好按账号保存，存储出错也能用',
  inAddress,
  fromAddress,
  remember,
  broken,
);
