import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { App as StarterApp } from '../starter/src/App.tsx';
import { createReplayFixture, scopes, versionOne, versionTwo } from '../starter/src/fixtures.ts';
import type { Scope } from '../starter/src/model.ts';

const target = process.env.LESSON_TARGET ?? resolve(import.meta.dirname, '../solution');
const { App } = (await import(`${target}/src/App.tsx`)) as { App: typeof StarterApp };
const [home, sibling, other] = scopes;

afterEach(cleanup);

function same<T>(actual: T, expected: T, message: string) {
  expect(
    actual,
    `${message}\n期望：${JSON.stringify(expected)}\n实际：${JSON.stringify(actual)}`,
  ).toEqual(expected);
}

function flush() {
  return act(async () => {
    await Promise.resolve();
  });
}

async function mount(fixture = createReplayFixture()) {
  const view = render(<App api={fixture.api} />);
  await flush();
  return { ...view, fixture };
}

async function switchTo(scope: Scope) {
  const option = screen.queryByRole<HTMLOptionElement>('option', {
    name: `${scope.tenantName}／${scope.workspaceName}`,
  });
  same(Boolean(option), true, '切换器需要显示已授权的目标工作区。');
  fireEvent.change(screen.getByRole('combobox', { name: '切换空间' }), {
    target: { value: option?.value },
  });
  await flush();
}

function clickRun(title: string) {
  const button = screen.queryByRole('button', { name: title });
  same(Boolean(button), true, '在当前工作区的列表中应该能点开这条运行。');
  fireEvent.click(button!);
}

function historyContains(title: string) {
  return Boolean(
    within(screen.getByRole('region', { name: '运行记录' })).queryByRole('button', { name: title }),
  );
}

function detailText() {
  return screen.getByRole('region', { name: '运行回放' }).textContent ?? '';
}

function shownTimes(text: string) {
  return detailText().split(text).length - 1;
}

async function deliver(
  fixture: ReturnType<typeof createReplayFixture>,
  scope: Scope,
  runId: string,
  text: string,
) {
  await act(async () => {
    fixture.emit(scope, runId, text);
    await Promise.resolve();
  });
}

async function complete(
  fixture: ReturnType<typeof createReplayFixture>,
  scope: Scope,
  outcome: 'ok' | 'error' = 'ok',
  which: 'first' | 'last' = 'first',
) {
  await act(async () => {
    same(fixture.settle(scope, outcome, which), true, '先留下指定工作区的待完成请求，再交付结果。');
    await Promise.resolve();
  });
}

it('能在获准访问的租户和个人工作区之间切换', async () => {
  await mount();
  await switchTo(sibling);
  same(historyContains('华东高铁复核'), true, '切换到同租户的差旅复核，应显示它自己的列表。');
  await switchTo(other);
  same(historyContains('海岬采购记录'), true, '同一身份切到另一个已授权租户，应能打开其运营中心。');
});

it('同名工作区使用租户和工作区编号区分', async () => {
  await mount();
  const homeOption = screen.queryByRole<HTMLOptionElement>('option', {
    name: '晴川商旅／运营中心',
  });
  const otherOption = screen.queryByRole<HTMLOptionElement>('option', {
    name: '海岬商贸／运营中心',
  });
  same(
    Boolean(homeOption && otherOption && homeOption.value !== otherOption.value),
    true,
    '两个运营中心的选项必须同时存在且指向不同的身份范围。',
  );
  await switchTo(other);
  same(historyContains('周一差旅核对'), false, '海岬的同名工作区不能读到晴川的运行。');
});

it('切换时清除旧工作区的详情与选择', async () => {
  await mount();
  clickRun('周一差旅核对');
  await switchTo(other);
  same(
    detailText().includes('选择一条运行记录'),
    true,
    '进入一个没有选过运行的新工作区，从未选择状态开始。',
  );
  same(
    screen.queryByRole('button', { pressed: true })?.textContent ?? '',
    '',
    '即使新旧区的运行编号相同，也不能沿用旧选择。',
  );
});

it('旧工作区的迟到列表不会覆盖当前列表', async () => {
  const fixture = createReplayFixture();
  fixture.holdNext(home);
  await mount(fixture);
  await switchTo(other);
  await complete(fixture, home);
  same(
    historyContains('海岬采购记录'),
    true,
    '海岬先返回，随后收到晴川的旧响应，海岬列表应当保留。',
  );
  same(historyContains('周一差旅核对'), false, '迟到结果不能把晴川运行塞进海岬列表。');
});

it('切走再切回后，第一次的迟到列表不会覆盖新列表', async () => {
  const fixture = createReplayFixture();
  fixture.holdNext(home);
  await mount(fixture);
  await switchTo(other);
  await deliver(fixture, home, 'run-1', '差额已复核');
  fixture.holdNext(home);
  await switchTo(home);
  await complete(fixture, home, 'ok', 'last');
  clickRun('周一差旅核对');
  same(shownTimes('差额已复核'), 1, '切回晴川后，第二次请求读到的新记录应显示出来。');
  await complete(fixture, home, 'ok', 'first');
  same(
    shownTimes('差额已复核'),
    1,
    '第一次请求也属于晴川，但它更早发出。它的旧结果迟到时，新记录应当保留。',
  );
});

it('旧工作区失败与重试的响应不会改变当前状态', async () => {
  const fixture = createReplayFixture();
  fixture.holdNext(home);
  await mount(fixture);
  await complete(fixture, home, 'error');
  fixture.holdNext(home);
  const retry = screen.queryByRole('button', { name: '重试' });
  same(Boolean(retry), true, '当前工作区读取失败时提供重试。');
  fireEvent.click(retry!);
  await switchTo(other);
  await complete(fixture, home, 'error');
  same(
    screen.queryByRole('alert')?.textContent ?? '',
    '',
    '晴川重试的迟到失败不能成为海岬的错误提示。',
  );
  same(historyContains('海岬采购记录'), true, '旧重试不能替换海岬已经读到的记录。');
});

it('切换后解除旧订阅，旧事件不会进入新时间线', async () => {
  const { fixture } = await mount();
  clickRun('周一差旅核对');
  await switchTo(other);
  clickRun('海岬采购记录');
  await act(async () => {
    fixture.emit(home, 'run-1', '晴川迟到事件');
    fixture.emit(other, 'run-1', '海岬新事件');
    await Promise.resolve();
  });
  same(fixture.activeSubscriptions(), 1, '退出晴川后只应保留当前海岬运行的一条订阅。');
  same(detailText().includes('晴川迟到事件'), false, '已经进入回调队列的晴川事件也要丢弃。');
  same(detailText().includes('海岬新事件'), true, '当前运行的事件仍要进入新时间线。');
});

it('列表刷新后同一事件只显示一次', async () => {
  const { fixture, rerender } = await mount();
  let refresh = 0;
  async function refreshList() {
    refresh += 1;
    rerender(<App api={fixture.api} refresh={refresh} />);
    await flush();
  }
  clickRun('周一差旅核对');
  await deliver(fixture, home, 'run-1', '差额已复核');
  same(shownTimes('差额已复核'), 1, '实时收到的事件应进入时间线。');
  await refreshList();
  same(shownTimes('差额已复核'), 1, '刷新后的记录已包含这条事件，和实时收到的是同一条。');

  fixture.holdNext(home);
  await refreshList();
  await deliver(fixture, home, 'run-1', '笔记已保存');
  await complete(fixture, home);
  same(shownTimes('笔记已保存'), 1, '刷新的结果比这条事件旧，已经收到的事件应当保留。');

  await deliver(fixture, home, 'run-1', '差额已复核');
  same(shownTimes('差额已复核'), 2, '序号不同的两条事件即使文字相同，也要各显示一次。');
});

it('切回原工作区可以恢复该工作区上次查看的运行', async () => {
  await mount();
  clickRun('周二差旅核对');
  await switchTo(other);
  clickRun('海岬采购记录');
  await switchTo(home);
  same(historyContains('周二差旅核对'), true, '返回晴川后，仍能读到它自己的既有历史。');
  same(detailText().includes('周二差旅核对'), true, '切回时只恢复晴川上次查看的详情。');
});

it('回放保留当次 Agent 版本、指令和工具清单', async () => {
  const view = await mount();
  view.fixture.publish({ ...versionTwo, version: 3 });
  clickRun('周一差旅核对');
  same(detailText().includes('差旅核对助手 v1'), true, '项目升级后仍须从历史运行读原版本。');
  same(detailText().includes(versionOne.instructions), true, '历史指令与运行当时的版本一起读取。');
  same(detailText().includes('save_note'), false, '当时没有授权保存笔记，旧回放不能补出现行工具。');
  clickRun('周二差旅核对');
  same(detailText().includes('差旅核对助手 v2'), true, '同项目的另一条运行使用各自固定的版本。');
  clickRun('回退后差旅核对');
  same(
    detailText().includes('差旅核对助手 v1'),
    true,
    '回退后发起的新运行使用 v1，早期的 v2 运行保持原记录。',
  );
  clickRun('早期手工核对');
  same(detailText().includes('未绑定 Agent 项目'), true, '旧运行缺少快照时按未绑定展示。');
});
