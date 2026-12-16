// use() 读的 Promise 为什么必须缓存，失败的 Promise 又该怎么处理。
// 在课程目录 lessons/remedial/r-6-suspense-concurrent 下运行：node examples/promise-cache.mjs

import { click, mount, sleep, typeInto } from './dom.mjs';
import { Component, createElement as h, Suspense, use, useState } from 'react';

// 收集 React 打出的错误信息，最后一起打印
const reactErrors = [];
console.error = (message) => reactErrors.push(String(message));

let requests = 0;
/** 假的请求：delayMs 后回来；delayMs 为 0 时是一个已经完成的 Promise，相当于读内存里的数据 */
function fetchSuggestions(query, delayMs) {
  requests += 1;
  if (delayMs === 0) return Promise.resolve([`${query} 建议`]);
  return new Promise((resolve) => setTimeout(() => resolve([`${query} 建议`]), delayMs));
}

function page(Suggestions) {
  return h(Suspense, { fallback: h('p', null, '正在加载') }, h(Suggestions));
}

async function scene(title, element) {
  requests = 0;
  reactErrors.length = 0;
  const { container, unmount } = mount(element);
  await sleep(1000);
  console.log(title);
  console.log(`   1 秒后页面上：${container.textContent}，一共请求了 ${requests} 次`);
  console.log(`   React 的报错：${reactErrors.length === 0 ? '没有' : reactErrors[0]}`);
  unmount();
}

// region uncached
function UncachedSlow() {
  const items = use(fetchSuggestions('react', 30)); // 每次渲染都是一个新的 Promise
  return h('p', null, items.join());
}
// endregion uncached

function UncachedInstant() {
  return h('p', null, use(fetchSuggestions('react', 0)).join());
}

// region cached
const cache = new Map();
function getSuggestions(query) {
  if (!cache.has(query)) cache.set(query, fetchSuggestions(query, 30));
  return cache.get(query);
}

function Cached() {
  return h('p', null, use(getSuggestions('react')).join());
}
// endregion cached

await scene('① 渲染里新建 Promise，请求 30 毫秒后回来', page(UncachedSlow));
await scene('② 渲染里新建 Promise，而且已经完成', page(UncachedInstant));
await scene('③ 按关键词缓存 Promise', page(Cached));

class ErrorBoundary extends Component {
  state = { error: null, resetKey: this.props.resetKey };
  static getDerivedStateFromError(error) {
    return { error };
  }
  static getDerivedStateFromProps(props, state) {
    // 换了关键词就清掉错误，给子树一次重新加载的机会
    return props.resetKey === state.resetKey ? null : { error: null, resetKey: props.resetKey };
  }
  retry = () => {
    this.props.onRetry();
    this.setState({ error: null });
  };
  render() {
    if (!this.state.error) return this.props.children;
    return h(
      'p',
      null,
      `出错：${this.state.error.message}`,
      h('button', { onClick: this.retry }, '重试'),
    );
  }
}

/** 请求 30 毫秒后回来；failTimes 次之前都失败 */
function flakyFetch(query, failTimes) {
  requests += 1;
  const fail = requests <= failTimes;
  return new Promise((resolve, reject) =>
    setTimeout(
      () => (fail ? reject(new Error(`加载「${query}」失败`)) : resolve([`${query} 建议`])),
      30,
    ),
  );
}

// region loader
function createLoader({ failTimes, evictOnFailure }) {
  const cache = new Map();
  return {
    load(query) {
      let promise = cache.get(query);
      if (promise === undefined) {
        promise = flakyFetch(query, failTimes);
        cache.set(query, promise);
        if (evictOnFailure) promise.catch(() => cache.delete(query)); // 一失败就移出缓存
      }
      return promise;
    },
    forget: (query) => cache.delete(query),
  };
}
// endregion loader

function LoadedSuggestions({ loader, query }) {
  return h('p', null, use(loader.load(query)).join());
}

function SearchWithBoundary({ loader }) {
  const [query, setQuery] = useState('x');
  return [
    h('input', { key: 'i', value: query, onChange: (event) => setQuery(event.target.value) }),
    h(
      ErrorBoundary,
      { key: 'b', resetKey: query, onRetry: () => loader.forget(query) },
      h(Suspense, { fallback: h('p', null, '正在加载') }, h(LoadedSuggestions, { loader, query })),
    ),
  ];
}

{
  requests = 0;
  const loader = createLoader({ failTimes: 1, evictOnFailure: false });
  const { container, unmount } = mount(h(SearchWithBoundary, { loader }));
  const text = () => container.querySelector('p').firstChild.textContent; // 不含「重试」按钮的文字
  console.log('④ 失败的 Promise 留在缓存里，点「重试」才移出（只有第一次请求失败）');
  await sleep(500);
  console.log(`   查 x：${text()}`);
  typeInto(container.querySelector('input'), 'y');
  await sleep(500);
  console.log(`   换成 y：${text()}`);
  typeInto(container.querySelector('input'), 'x');
  await sleep(500);
  console.log(`   换回 x：${text()}，一共请求了 ${requests} 次`);
  click(container.querySelector('button'));
  await sleep(500);
  console.log(`   点重试：${text()}，一共请求了 ${requests} 次`);
  unmount();
}

{
  requests = 0;
  const loader = createLoader({ failTimes: Infinity, evictOnFailure: true });
  const { container, unmount } = mount(h(SearchWithBoundary, { loader }));
  await sleep(1000);
  console.log('⑤ 一失败就移出缓存（服务端一直失败）');
  console.log(
    `   1 秒后页面上：${container.querySelector('p').textContent}，一共请求了 ${requests} 次`,
  );
  unmount();
}
