// 闭包、依赖、清理和竞态：在 Node 里用 jsdom 渲染真实的 React 组件，对比起始代码和参考答案里的 Hook。
// 在课程目录 lessons/remedial/r-4-hook-closures-deps 下运行：node examples/closures.mjs

import { setTimeout as sleep } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { createElement as h, startTransition, Suspense, use, useState } from 'react';

const { window } = new JSDOM('<!doctype html><body></body>');
globalThis.window = window;
globalThis.document = window.document;
// react-dom 加载时会检查页面支持哪些事件，要等 document 准备好再加载它
const { createRoot } = await import('react-dom/client');

const starter = {
  ...(await import('../starter/src/useInterval.ts')),
  ...(await import('../starter/src/useEventListener.ts')),
  ...(await import('../starter/src/useLatestRequest.ts')),
};
const solution = {
  ...(await import('../solution/src/useInterval.ts')),
  ...(await import('../solution/src/useEventListener.ts')),
  ...(await import('../solution/src/useLatestRequest.ts')),
};
const depsAdded = await import('./lint-cases/interval-deps-added.ts');
const refInRender = await import('./lint-cases/ref-in-render.ts');
const requestDepsAdded = await import('./lint-cases/request-deps-added.ts');

/** 挂载一个组件；返回页面文字、重新渲染和卸载的方法 */
function mount(Component, props = {}) {
  const container = window.document.createElement('div');
  const root = createRoot(container);
  root.render(h(Component, props));
  return {
    text: () => container.textContent,
    rerender: (next) => root.render(h(Component, next)),
    click: () => container.querySelector('button').click(),
    unmount: () => root.unmount(),
  };
}

// region stale
console.log('① 计时器每 50 毫秒执行 setCount(count + 1)，过 300 毫秒后：');
for (const [label, hooks] of [
  ['起始代码（依赖写 []）', starter],
  ['参考答案', solution],
]) {
  const page = mount(function Counter() {
    const [count, setCount] = useState(0);
    hooks.useInterval(() => setCount(count + 1), 50);
    return h('p', null, count);
  });
  await sleep(330);
  console.log(`   ${label}：count = ${page.text()}`);
  page.unmount();
}
// endregion stale

// region reset
console.log('② 每 20 毫秒重新渲染一次，间隔 50 毫秒，300 毫秒内回调执行了几次：');
for (const [label, useInterval] of [
  ['按提示补上依赖 [callback, delay]', depsAdded.useInterval],
  ['参考答案', solution.useInterval],
]) {
  let ticks = 0;
  function Busy({ version }) {
    useInterval(() => (ticks += 1), 50);
    return h('p', null, version);
  }
  const page = mount(Busy, { version: 0 });
  for (let version = 1; version <= 15; version += 1) {
    await sleep(20);
    page.rerender({ version });
  }
  console.log(`   ${label}：${ticks} 次`);
  page.unmount();
}
// endregion reset

// region discarded
console.log('③ 过渡里换成 B 时有组件挂起，React 丢掉这次渲染；之后计时器触发：');
const never = new Promise(() => {});
for (const [label, useInterval] of [
  ['渲染时写 ref.current', refInRender.useInterval],
  ['参考答案（useEffectEvent）', solution.useInterval],
]) {
  const seen = [];
  function Ticker({ label: name }) {
    useInterval(() => seen.push(name), 50);
    return h('p', null, name);
  }
  function Pending({ when }) {
    if (when) use(never);
    return null;
  }
  function Page() {
    const [name, setName] = useState('A');
    return h(
      Suspense,
      { fallback: h('p', null, '加载中') },
      h('button', { onClick: () => startTransition(() => setName('B')) }, '换成 B'),
      h(Ticker, { label: name }),
      h(Pending, { when: name === 'B' }),
    );
  }
  const page = mount(Page);
  await sleep(10);
  page.click();
  await sleep(70);
  console.log(
    `   ${label}：页面上是「${page.text().replace('换成 B', '')}」，回调读到「${seen.at(-1)}」`,
  );
  page.unmount();
}
// endregion discarded

// region cleanup
console.log(
  '④ 监听的事件类型从 keydown 换成 keyup，再卸载组件，之后分别派发一次 keydown 和 keyup：',
);
for (const [label, hooks] of [
  ['起始代码（没有清理函数）', starter],
  ['参考答案', solution],
]) {
  const calls = [];
  function Listener({ type }) {
    hooks.useEventListener(window, type, (event) => calls.push(event.type));
    return null;
  }
  const page = mount(Listener, { type: 'keydown' });
  await sleep(10);
  page.rerender({ type: 'keyup' });
  await sleep(10);
  page.unmount();
  window.dispatchEvent(new window.Event('keydown'));
  window.dispatchEvent(new window.Event('keyup'));
  console.log(`   ${label}：卸载后还收到了 ${calls.length} 个事件 ${JSON.stringify(calls)}`);
}
// endregion cleanup

// region race
console.log('⑤ 先搜「a」（100 毫秒后返回），马上改搜「ag」（20 毫秒后返回）：');
const slowFirst = (key) =>
  new Promise((resolve) => setTimeout(() => resolve(`「${key}」的结果`), key === 'a' ? 100 : 20));
for (const [label, hooks] of [
  ['起始代码', starter],
  ['参考答案', solution],
]) {
  function Search({ query }) {
    const { data } = hooks.useLatestRequest(query, slowFirst);
    return h('p', null, data ?? '');
  }
  const page = mount(Search, { query: 'a' });
  await sleep(5);
  page.rerender({ query: 'ag' });
  await sleep(150);
  console.log(`   ${label}：关键词是「ag」，页面上显示 ${page.text()}`);
  page.unmount();
}
// endregion race

// region inline-load
console.log('⑥ 调用方每次渲染都传一个新的加载函数，200 毫秒内发出的请求数：');
for (const [label, useLatestRequest] of [
  ['按提示补上依赖 [key, load]', requestDepsAdded.useLatestRequest],
  ['参考答案', solution.useLatestRequest],
]) {
  let requests = 0;
  function Search() {
    const { data } = useLatestRequest('agent', (key) => {
      requests += 1;
      return Promise.resolve(`「${key}」的结果`);
    });
    return h('p', null, data ?? '');
  }
  const page = mount(Search);
  await sleep(200);
  page.unmount();
  console.log(`   ${label}：${requests} 个`);
}
// endregion inline-load
