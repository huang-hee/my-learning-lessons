import { act, cleanup, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, test } from 'vitest';
import type * as StoreModule from '../solution/src/store/conversationStore.ts';
import type * as StorePageModule from '../solution/src/store/StorePage.tsx';
import {
  explainRenderError,
  interact,
  load,
  loadRenderLog,
  page,
  renderedDuring,
  renderPage,
} from './harness.tsx';

afterEach(() => {
  cleanup();
});

const loadStore = () => load<typeof StoreModule>('store/conversationStore.ts');
const loadStorePage = () => load<typeof StorePageModule>('store/StorePage.tsx');

test('store 版：组件只在自己选取的数据变了时才重新渲染', async () => {
  const { StorePage } = await loadStorePage();
  const log = await loadRenderLog('store/StorePage.tsx');
  log.resetRenderCounts();
  renderPage(StorePage, 'store 版');

  expect(
    renderedDuring(log, () => page.select('前端周会')),
    '选中有未读的会话：选中项和未读数变了，只有会话列表、未读数、会话详情应该重新渲染',
  ).toEqual(['会话列表', '未读数', '会话详情']);

  expect(
    renderedDuring(log, () => page.type('周')),
    '输入搜索词：只有搜索词变了，只有搜索框和会话列表应该重新渲染。' +
      '未读数也渲染了的话：它的 selector 每次返回新对象 { total, chats }，' +
      '要用传入的 isEqual 判断内容没变，返回上一次的结果',
  ).toEqual(['搜索框', '会话列表']);

  expect(
    renderedDuring(log, () => page.receive('产品评审')),
    '没选中的会话来消息：只有会话列表和未读数应该重新渲染；' +
      '会话详情选取的是「前端周会」这个会话对象，它没变',
  ).toEqual(['会话列表', '未读数']);
});

test('store 版：selector 每次返回新对象也不会无限渲染', async () => {
  const { createStore, useStore } = await loadStore();
  const store = createStore({ count: 1, other: 0 });
  let renders = 0;
  function Probe() {
    renders += 1;
    // 每次都返回一个新对象，也没有传 isEqual
    const view = useStore(store, (state) => ({ count: state.count }));
    return <p data-testid="probe">{view.count}</p>;
  }

  try {
    render(<Probe />);
  } catch (error) {
    throw explainRenderError(error, '渲染一个 selector 返回新对象的组件时出错');
  }
  expect(screen.getByTestId('probe').textContent, '组件应该显示 store 里的 count').toBe('1');
  expect(renders, '挂载时组件只应渲染 1 次').toBe(1);

  interact(
    () => act(() => store.setState((state) => ({ ...state, count: 2 }))),
    'store 里的 count 改成 2',
  );
  expect(
    screen.getByTestId('probe').textContent,
    'store 里的 count 改成 2 后，组件应该随之更新；没更新说明还没订阅 store',
  ).toBe('2');
  expect(renders, 'store 变一次，组件只应多渲染 1 次').toBe(2);
});

test('store 版：取消订阅后不再收到通知，其他订阅者不受影响', async () => {
  const { createStore } = await loadStore();
  const store = createStore({ count: 0 });
  const calls = { first: 0, second: 0 };
  const unsubscribeFirst = store.subscribe(() => {
    calls.first += 1;
  });
  store.subscribe(() => {
    calls.second += 1;
  });

  store.setState((state) => ({ count: state.count + 1 }));
  expect(calls.first, '状态改变后，订阅者应该被调用 1 次').toBe(1);
  expect(calls.second, '状态改变后，每个订阅者都应该被调用 1 次').toBe(1);
  expect(store.getState(), 'setState 之后 getState 应该返回新状态').toEqual({ count: 1 });

  unsubscribeFirst();
  store.setState((state) => ({ count: state.count + 1 }));
  expect(calls.first, '调用 subscribe 返回的函数取消订阅后，状态再变也不应该通知它').toBe(1);
  expect(calls.second, '取消的是另一个订阅者，这个订阅者应该照常收到通知').toBe(2);
});

test('store 版：服务端渲染时输出初始状态', async () => {
  const { StorePage } = await loadStorePage();
  let html: string;
  try {
    html = renderToString(<StorePage />);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      '在服务端渲染 store 版页面时出错。服务端没有浏览器里的订阅和更新，' +
        'useSyncExternalStore 要用第三个参数 getServerSnapshot 取初始数据\n' +
        '期望：输出页面的 HTML\n' +
        `实际：抛出 ${message}`,
      { cause: error },
    );
  }
  expect(html, '服务端渲染出的 HTML 里应该有初始的未读数').toContain('6 条未读 · 3 个会话');
  expect(html, '服务端渲染出的 HTML 里应该有会话列表').toContain('Agent 服务排障');
});
