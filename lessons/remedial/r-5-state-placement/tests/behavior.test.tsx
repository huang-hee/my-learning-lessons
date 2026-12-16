import { cleanup } from '@testing-library/react';
import { afterEach, test } from 'vitest';
import type * as ContextPageModule from '../solution/src/context/ContextPage.tsx';
import type * as LiftedPageModule from '../solution/src/lifted/LiftedPage.tsx';
import type * as StorePageModule from '../solution/src/store/StorePage.tsx';
import { expectConsistentBehavior, load, renderPage } from './harness.tsx';

afterEach(() => {
  cleanup();
});

// 三版跑同一个操作脚本：状态放的地方不同，用户看到的结果必须一样

test('状态提升版：搜索、选中、来消息、全部已读后，列表、未读数和详情都正确', async () => {
  const { LiftedPage } = await load<typeof LiftedPageModule>('lifted/LiftedPage.tsx');
  renderPage(LiftedPage, '状态提升版');
  expectConsistentBehavior();
});

test('Context 版：搜索、选中、来消息、全部已读后，列表、未读数和详情都正确', async () => {
  const { ContextPage } = await load<typeof ContextPageModule>('context/ContextPage.tsx');
  renderPage(ContextPage, 'Context 版');
  expectConsistentBehavior();
});

test('store 版：搜索、选中、来消息、全部已读后，列表、未读数和详情都正确', async () => {
  const { StorePage } = await load<typeof StorePageModule>('store/StorePage.tsx');
  renderPage(StorePage, 'store 版');
  expectConsistentBehavior();
});
