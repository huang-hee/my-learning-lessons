import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import type { ListSnapshot, Session, SessionApi } from '../solution/src/session-api.ts';
import type * as CacheModule from '../solution/src/session-cache.ts';
import type { SessionCache } from '../solution/src/session-cache.ts';
import type * as PreferencesModule from '../solution/src/view-preferences.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;
const { createSessionCache, getVisibleRows } = (await import(
  join(target, 'src', 'session-cache.ts')
)) as typeof CacheModule;
const { loadFilter, preferenceKey, saveFilter } = (await import(
  join(target, 'src', 'view-preferences.ts')
)) as typeof PreferencesModule;
const reviewer: Session[] = [
  { id: '01', title: '差旅住宿上限核对', detail: '每晚 650 元', archived: false },
  { id: '02', title: '成都差旅通知草稿', detail: '报销附件', archived: false },
  { id: '03', title: '差旅制度原文留档', detail: '第 2 版', archived: true },
];
const coordinator: Session[] = [
  { id: '01', title: '区域走访安排', detail: '走访需求', archived: false },
];

function failure(action: string, expected: string, actual: string, cause?: unknown): Error {
  return new Error(`发生了什么：${action}\n期望什么：${expected}\n实际是什么：${actual}`, {
    cause,
  });
}

function check(actual: unknown, expected: unknown, action: string) {
  if (!isDeepStrictEqual(actual, expected)) {
    throw failure(action, JSON.stringify(expected) ?? '无值', JSON.stringify(actual) ?? '无值');
  }
}

function perform<T>(action: string, expected: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw failure(action, expected, `提前抛错（${reason}）`, error);
  }
}

async function waitForRow(title: string, action: string): Promise<void> {
  try {
    await screen.findByText(title);
  } catch {
    const selectedFilter = screen.queryByRole('button', { pressed: true })?.textContent ?? '未选中';
    const visibleRows = screen
      .queryAllByRole('listitem')
      .map((row) => row.getAttribute('aria-label'));
    throw failure(
      action,
      `使用当前账号的筛选，并在列表显示「${title}」`,
      `等待结束仍未显示。当前筛选为「${selectedFilter}」，可见会话为 ${JSON.stringify(visibleRows)}`,
    );
  }
}

function confirmedState(cache: SessionCache) {
  const state = cache.getSnapshot();
  return {
    快照版本: state.confirmed?.revision ?? null,
    第一行已归档: getVisibleRows(state)[0]?.archived ?? null,
  };
}

function readState(cache: SessionCache) {
  const { refreshing, readError } = cache.getSnapshot();
  return { 正在读取: refreshing, 读取失败: readError };
}

function snapshot(revision: number, archived: string[] = ['03']): ListSnapshot {
  return {
    revision,
    rows: reviewer.map((row) => ({ ...row, archived: archived.includes(row.id) })),
  };
}

function deferSnapshot() {
  return Promise.withResolvers<ListSnapshot>();
}

async function complete(response: ReturnType<typeof deferSnapshot>, value: ListSnapshot | Error) {
  await act(async () => {
    if (value instanceof Error) response.reject(value);
    else response.resolve(value);
    await response.promise.catch(() => undefined);
  });
}

function mockApi() {
  return {
    list: vi.fn<SessionApi['list']>((account) =>
      Promise.resolve(account === 'reviewer' ? snapshot(0) : { revision: 0, rows: coordinator }),
    ),
    setArchived: vi.fn<SessionApi['setArchived']>(),
  };
}

function changeAccount(id: 'reviewer' | 'coordinator') {
  fireEvent.change(screen.getByRole('combobox', { name: '演示账号' }), { target: { value: id } });
}

function rowButtons(index: number) {
  const row = screen.queryByRole('listitem', { name: reviewer[index]?.title });
  return row ? within(row) : null;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

test('切回已加载账号时直接复用它的列表', async () => {
  const api = mockApi();
  render(<App api={api} />);
  await waitForRow('差旅住宿上限核对', '首次打开林晓的列表');
  changeAccount('coordinator');
  await waitForRow('区域走访安排', '切换到周宁后等待加载列表');
  changeAccount('reviewer');
  check(Boolean(screen.queryByText('差旅住宿上限核对')), true, '切回林晓后检查立即显示的行');
  check(
    api.list.mock.calls.map(([account]) => account),
    ['reviewer', 'coordinator'],
    '切回有缓存的账号后统计读取所属账号',
  );
});

test('刷新失败时保留该账号已加载的列表', async () => {
  const api = mockApi();
  const cache = createSessionCache(api, 'reviewer');
  await cache.refresh('normal');
  const failed = deferSnapshot();
  api.list.mockReturnValueOnce(failed.promise);
  const reading = cache.refresh('fail');
  check(getVisibleRows(cache.getSnapshot()).length, 3, '刷新开始时查看原列表');
  failed.reject(new Error('读取失败'));
  await reading;
  check(
    {
      可见行数: getVisibleRows(cache.getSnapshot()).length,
      读取失败: cache.getSnapshot().readError,
    },
    { 可见行数: 3, 读取失败: true },
    '刷新失败后检查列表与错误提示依据',
  );
});

test('晚到的旧列表不能覆盖已确认的较新快照', async () => {
  const api = mockApi();
  const cache = createSessionCache(api, 'reviewer');
  const old = deferSnapshot();
  api.list.mockReturnValueOnce(old.promise).mockResolvedValueOnce(snapshot(2, ['01', '03']));
  const slow = cache.refresh('slow');
  await cache.refresh('normal');
  old.resolve(snapshot(1));
  await slow;
  check(
    confirmedState(cache),
    { 快照版本: 2, 第一行已归档: true },
    '较新的快照显示后，旧读请求才返回',
  );

  const beforeArchive = deferSnapshot();
  api.list.mockReturnValueOnce(beforeArchive.promise);
  api.setArchived.mockResolvedValueOnce(snapshot(3, ['03']));
  const pendingRead = cache.refresh('slow');
  await cache.setArchived('01', false, 'normal');
  beforeArchive.resolve(snapshot(2, ['01', '03']));
  await pendingRead;
  check(
    confirmedState(cache),
    { 快照版本: 3, 第一行已归档: false },
    '恢复第一行已确认后，写入之前的旧读取才返回',
  );

  const earlierFailure = deferSnapshot();
  const latest = deferSnapshot();
  api.list.mockReturnValueOnce(earlierFailure.promise).mockReturnValueOnce(latest.promise);
  const failedRead = cache.refresh('fail');
  const latestRead = cache.refresh('slow');
  earlierFailure.reject(new Error('较早的读取失败'));
  await failedRead;
  const during = readState(cache);
  latest.resolve(snapshot(4));
  await latestRead;
  check(
    { 新请求在途时: during, 新请求成功后: readState(cache) },
    {
      新请求在途时: { 正在读取: true, 读取失败: false },
      新请求成功后: { 正在读取: false, 读取失败: false },
    },
    '较早的读取失败时，较新的读取仍在等待',
  );

  const earlierStarted = deferSnapshot();
  api.list.mockReturnValueOnce(earlierStarted.promise).mockResolvedValueOnce(snapshot(5));
  const firstRead = cache.refresh('slow');
  await cache.refresh('normal');
  earlierStarted.resolve(snapshot(6, ['01', '03']));
  await firstRead;
  check(
    confirmedState(cache),
    { 快照版本: 6, 第一行已归档: true },
    '先发起的读取最后返回，但它带回了更高版本的快照',
  );
});

test('切换账号后只显示当前账号的会话和提示', async () => {
  const api = mockApi();
  const old = deferSnapshot();
  api.list.mockReturnValueOnce(old.promise);
  render(<App api={api} />);
  changeAccount('coordinator');
  await waitForRow('区域走访安排', '林晓的读取尚未完成时切换到周宁');
  await complete(old, snapshot(0));
  check(
    {
      显示周宁的会话: Boolean(screen.queryByText('区域走访安排')),
      显示林晓的会话: Boolean(screen.queryByText('差旅住宿上限核对')),
    },
    { 显示周宁的会话: true, 显示林晓的会话: false },
    '林晓的首屏列表在切换到周宁之后返回',
  );

  changeAccount('reviewer');
  const failure = deferSnapshot();
  api.setArchived.mockReturnValueOnce(failure.promise);
  const archive = rowButtons(0)?.queryByRole('button', { name: '归档' });
  check(Boolean(archive), true, '切回林晓后检查归档入口');
  fireEvent.click(archive!);
  changeAccount('coordinator');
  await waitForRow('区域走访安排', '林晓的写入尚未完成时切换到周宁');
  await complete(failure, new Error('林晓归档失败'));
  check(
    {
      显示周宁的会话: Boolean(screen.queryByText('区域走访安排')),
      显示错误提示: Boolean(screen.queryByRole('alert')),
    },
    { 显示周宁的会话: true, 显示错误提示: false },
    '同 ID 的另一账号正在显示时，先前账号的写入失败',
  );
});

test('归档与恢复在请求确认前立即更新行状态', async () => {
  const api = mockApi();
  const archive = deferSnapshot();
  const restore = deferSnapshot();
  api.setArchived.mockReturnValueOnce(archive.promise).mockReturnValueOnce(restore.promise);
  render(<App api={api} />);
  await waitForRow('差旅住宿上限核对', '执行归档前等待列表加载');
  fireEvent.click(rowButtons(0)!.getByRole('button', { name: '归档' }));
  check(
    {
      显示已归档: Boolean(rowButtons(0)?.queryByText('已归档')),
      显示待确认: Boolean(rowButtons(0)?.queryByText('待确认')),
    },
    { 显示已归档: true, 显示待确认: true },
    '归档发出后让响应保持未完成',
  );
  await complete(archive, snapshot(1, ['01', '03']));
  fireEvent.click(rowButtons(0)!.getByRole('button', { name: '恢复' }));
  check(
    {
      显示进行中: Boolean(rowButtons(0)?.queryByText('进行中')),
      显示待确认: Boolean(rowButtons(0)?.queryByText('待确认')),
    },
    { 显示进行中: true, 显示待确认: true },
    '恢复发出后让响应保持未完成',
  );
  await complete(restore, snapshot(2));
  check(
    api.setArchived.mock.calls.map((args) => args.slice(0, 3)),
    [
      ['reviewer', '01', true],
      ['reviewer', '01', false],
    ],
    '归档和恢复各提交一次明确的目标状态',
  );
});

test('一条写入失败时只撤销该行并保留其他行的改动', async () => {
  const api = mockApi();
  const first = deferSnapshot();
  const second = deferSnapshot();
  const third = deferSnapshot();
  api.setArchived
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(third.promise);
  const cache = createSessionCache(api, 'reviewer');
  await cache.refresh('normal');
  const failure = cache.setArchived('01', true, 'fail');
  const fast = cache.setArchived('02', true, 'normal');
  const slow = cache.setArchived('03', false, 'slow');
  second.resolve(snapshot(1, ['02', '03']));
  await fast;
  first.reject(new Error('归档失败'));
  await failure;
  check(
    getVisibleRows(cache.getSnapshot()).map((row) => row.archived),
    [false, true, false],
    '第二行已确认归档、第三行仍在恢复时，让第一行归档失败',
  );
  check([...cache.getSnapshot().writeErrors], ['01'], '检查失败记录是否只归到第一行');
  third.resolve(snapshot(2, ['02']));
  await slow;
  check(cache.getSnapshot().pending.size, 0, '所有写入完成后检查待确认数量');

  const late = deferSnapshot();
  api.setArchived.mockReturnValueOnce(late.promise);
  const rearchive = cache.setArchived('03', true, 'slow');
  api.list.mockResolvedValueOnce(snapshot(4, ['01', '02', '03']));
  await cache.refresh('normal');
  late.resolve(snapshot(3, ['02', '03']));
  await rearchive;
  check(
    getVisibleRows(cache.getSnapshot()).map((row) => row.archived),
    [true, true, true],
    '刷新看到其他客户端已归档第一行，第三行较早的写入快照才返回',
  );
});

test('同一行待确认时不会发送第二次变更', async () => {
  const api = mockApi();
  const archive = deferSnapshot();
  api.setArchived.mockReturnValue(archive.promise);
  const cache = createSessionCache(api, 'reviewer');
  await cache.refresh('normal');
  const first = cache.setArchived('01', true, 'slow');
  const second = cache.setArchived('01', false, 'normal');
  check(api.setArchived.mock.calls.length, 1, '不等归档完成，直接从另一个入口再次变更该行');
  archive.resolve(snapshot(1, ['01', '03']));
  await Promise.all([first, second]);
  check(getVisibleRows(cache.getSnapshot())[0]?.archived, true, '第一次归档完成后读取行状态');
});

test('重新打开时按账号恢复筛选且只保存筛选值', async () => {
  const api = mockApi();
  const first = render(<App api={api} />);
  await waitForRow('差旅住宿上限核对', '设置林晓的筛选前等待列表加载');
  fireEvent.click(
    within(screen.getByRole('group', { name: '会话筛选' })).getByRole('button', {
      name: '已归档',
    }),
  );
  changeAccount('coordinator');
  await waitForRow('区域走访安排', '林晓选择「已归档」后切换到周宁');
  fireEvent.click(screen.getByRole('button', { name: '进行中' }));
  first.unmount();
  render(<App api={api} />);
  await waitForRow('差旅制度原文留档', '重新打开页面并恢复林晓的「已归档」筛选');
  check(
    Boolean(screen.queryByText('差旅住宿上限核对')),
    false,
    '重新打开林晓账号后检查已归档筛选是否恢复',
  );
  changeAccount('coordinator');
  await waitForRow('区域走访安排', '重新打开页面后切换到周宁并恢复其「进行中」筛选');
  check(
    screen.getByRole('button', { name: '进行中' }).getAttribute('aria-pressed'),
    'true',
    '切换到周宁后查看它自己的筛选条件',
  );
  const values = Array.from({ length: localStorage.length }, (_, i) => {
    const key = localStorage.key(i);
    return key === null ? null : localStorage.getItem(key);
  });
  check(values.sort(), ['"active"', '"archived"'], '检查浏览器持久化内容');
});

test('偏好数据损坏或无法访问时使用可继续操作的默认筛选', async () => {
  perform('保存已归档筛选', '正常保存筛选', () => saveFilter('reviewer', 'archived'));
  check(
    perform('读取已保存的筛选', '恢复已归档筛选', () => loadFilter('reviewer')),
    'archived',
    '读回一个合法筛选',
  );
  for (const bad of ['{', '{"filter":"active"}', '"unknown"', 'null']) {
    localStorage.setItem(preferenceKey('reviewer'), bad);
    const action = `读取损坏的筛选偏好 ${bad}`;
    check(
      perform(action, '回到默认的「全部」筛选', () => loadFilter('reviewer')),
      'all',
      action,
    );
  }
  const getter = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('无法读取存储');
  });
  const setter = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('存储写入失败');
  });
  check(
    perform('浏览器拒绝读取偏好时恢复筛选', '回到默认的「全部」筛选', () => loadFilter('reviewer')),
    'all',
    '浏览器拒绝读取偏好时恢复筛选',
  );
  perform('浏览器拒绝保存偏好时切换筛选', '忽略存储错误，页面仍可切换筛选', () =>
    saveFilter('reviewer', 'archived'),
  );
  getter.mockClear();
  setter.mockClear();
  const api = mockApi();
  render(<App api={api} />);
  await waitForRow('差旅住宿上限核对', '浏览器拒绝读取偏好时打开林晓的列表');
  const group = within(screen.getByRole('group', { name: '会话筛选' }));
  check(
    group.getByRole('button', { name: '全部' }).getAttribute('aria-pressed'),
    'true',
    '读存储失败时打开页面',
  );
  fireEvent.click(group.getByRole('button', { name: '已归档' }));
  check(
    group.getByRole('button', { name: '已归档' }).getAttribute('aria-pressed'),
    'true',
    '写存储失败时切换筛选',
  );
  check(
    { 页面尝试读取: getter.mock.calls.length > 0, 页面尝试写入: setter.mock.calls.length > 0 },
    { 页面尝试读取: true, 页面尝试写入: true },
    '模拟读写都失败',
  );
});
