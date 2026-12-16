// useSyncExternalStore 的 getSnapshot：返回新对象会怎样，怎么缓存，服务端渲染要什么，store 更新是什么优先级。
// 在课程目录 lessons/remedial/r-5-state-placement 下运行：node examples/store-snapshot.mjs

import { JSDOM } from 'jsdom';
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import {
  act,
  createElement as h,
  startTransition,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

const { window } = new JSDOM('<!doctype html><div id="root"></div>');
globalThis.window = window;
globalThis.document = window.document;

// 只打印 React 报错的第一句，省掉组件栈
const reactErrors = [];
console.error = (message) => reactErrors.push(String(message).split('\n')[0]);

// region mini-store
function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    getState: () => state,
    setState(update) {
      state = update(state);
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
// endregion mini-store

const store = createStore({ unread: 6, query: '' });
let renders = 0;

/** 挂载一个读 store 的组件，再把 query 改一次（unread 不变），返回渲染次数和出错信息。 */
function mount(useView) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  renders = 0;
  reactErrors.length = 0;
  const root = createRoot(window.document.createElement('div'));
  const Badge = () => {
    renders += 1;
    return `未读 ${useView().unread}`;
  };
  try {
    act(() => root.render(h(Badge)));
    const afterMount = renders;
    act(() => store.setState((state) => ({ ...state, query: `${state.query}周` })));
    return `挂载渲染 ${afterMount} 次；只改 query 后又渲染 ${renders - afterMount} 次`;
  } catch (error) {
    return `渲染 ${renders} 次后抛出：${error.message.split('.')[0]}`;
  } finally {
    act(() => root.unmount());
  }
}

// region uncached
// ① getSnapshot 每次都返回一个新对象
const useUncached = () =>
  useSyncExternalStore(store.subscribe, () => ({ unread: store.getState().unread }));
// endregion uncached

// region cached-by-state
// ② 按状态缓存：状态对象没换，就返回上一次选出的结果
function useCachedByState() {
  const cache = useRef(null);
  return useSyncExternalStore(store.subscribe, () => {
    const state = store.getState();
    if (cache.current?.state !== state) {
      cache.current = { state, selected: { unread: state.unread } };
    }
    return cache.current.selected;
  });
}
// endregion cached-by-state

// region cached-with-equal
// ③ 状态换了，但选出的内容没变（浅比较相等），仍然返回旧的引用
function useCachedWithEqual() {
  const cache = useRef(null);
  return useSyncExternalStore(store.subscribe, () => {
    const state = store.getState();
    if (cache.current?.state === state) return cache.current.selected;
    const next = { unread: state.unread };
    const same = cache.current !== null && cache.current.selected.unread === next.unread;
    cache.current = { state, selected: same ? cache.current.selected : next };
    return cache.current.selected;
  });
}
// endregion cached-with-equal

console.log(`① 每次返回新对象：${mount(useUncached)}`);
console.log(`   React 先报的错：${reactErrors[0] ?? '（没有）'}`);
console.log(`② 按状态缓存：${mount(useCachedByState)}`);
console.log(`③ 按状态缓存，再比较选出的内容：${mount(useCachedWithEqual)}`);

// region server
// ④ 服务端渲染：没有浏览器里的订阅，只能用第三个参数 getServerSnapshot 取数据
const ServerBadge = ({ withServerSnapshot }) => {
  const unread = useSyncExternalStore(
    store.subscribe,
    () => store.getState().unread,
    withServerSnapshot ? () => store.getState().unread : undefined,
  );
  return h('p', null, `未读 ${unread}`);
};
// endregion server

for (const withServerSnapshot of [false, true]) {
  try {
    const html = renderToString(h(ServerBadge, { withServerSnapshot }));
    console.log(`④ 传了 getServerSnapshot：输出 ${html}`);
  } catch (error) {
    console.log(`④ 没传 getServerSnapshot：抛出 ${error.message}`);
  }
}

// region priority
// ⑤ 在 startTransition 里同时改组件 state 和 store：谁先出现在页面上
let setLocal;
function Both() {
  const [local, set] = useState(0);
  setLocal = set;
  const unread = useSyncExternalStore(store.subscribe, () => store.getState().unread);
  return `组件 state=${local}，store unread=${unread}`;
}
// endregion priority

const container = window.document.createElement('div');
const root = createRoot(container);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
act(() => root.render(h(Both)));
console.log(`⑤ 挂载后：${container.textContent}`);
globalThis.IS_REACT_ACT_ENVIRONMENT = false; // 下面要看真实的调度顺序，不用 act
startTransition(() => {
  setLocal(1);
  store.setState((state) => ({ ...state, unread: 7 }));
});
await Promise.resolve(); // 等一轮微任务：同步优先级的更新在这里完成
console.log(`   过渡里同时改两处，一轮微任务后：${container.textContent}`);
await nextMacrotask(); // 过渡更新由调度器在之后的宏任务里完成
console.log(`   再过一个宏任务：${container.textContent}`);
root.unmount();
