import { cleanup } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type * as ContextPageModule from '../solution/src/context/ContextPage.tsx';
import { load, loadRenderLog, page, renderedDuring, renderPage } from './harness.tsx';

afterEach(() => {
  cleanup();
});

const HINT =
  '常见原因：所有数据放在同一个 Context 里；拆开了，但 Provider 的 value 每次渲染都是新对象；' +
  '操作函数和状态放在一起，或者每次渲染都重新创建。';

test('Context 版：状态变化时，没用到这份数据的组件不重新渲染', async () => {
  const { ContextPage } = await load<typeof ContextPageModule>('context/ContextPage.tsx');
  const log = await loadRenderLog('context/ContextPage.tsx');
  log.resetRenderCounts();
  renderPage(ContextPage, 'Context 版');

  // 每一步先确认操作生效了（用到这份数据的组件渲染过），再看没用到它的组件
  const typed = renderedDuring(log, () => page.type('周'));
  expect(
    typed.includes('会话列表'),
    '输入搜索词后，会话列表应该重新渲染并筛选；没有渲染说明搜索还没生效，先满足 Context 版的行为要求',
  ).toBe(true);
  expect(
    typed.filter((name) => ['未读数', '会话详情', '工具栏', '页脚'].includes(name)),
    `输入搜索词只改了搜索词，未读数、会话详情、工具栏、页脚都没用到它，不应该重新渲染。${HINT}`,
  ).toEqual([]);

  const selected = renderedDuring(log, () => page.select('前端周会'));
  expect(selected.includes('会话详情'), '选中会话后，会话详情应该重新渲染').toBe(true);
  expect(
    selected.filter((name) => ['搜索框', '工具栏', '页脚'].includes(name)),
    `选中会话没有改搜索词，搜索框、工具栏、页脚不应该重新渲染。${HINT}`,
  ).toEqual([]);

  const received = renderedDuring(log, () => page.receive('产品评审'));
  expect(received.includes('未读数'), '来消息后，未读数应该重新渲染').toBe(true);
  expect(
    received.filter((name) => ['搜索框', '工具栏', '页脚'].includes(name)),
    `来消息只改了会话的未读数，搜索框、工具栏、页脚不应该重新渲染。${HINT}`,
  ).toEqual([]);
});
