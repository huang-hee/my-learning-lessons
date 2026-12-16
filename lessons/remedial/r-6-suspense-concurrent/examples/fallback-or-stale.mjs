// 新数据没到、组件挂起时，React 什么时候换成占位，什么时候保留旧画面。每一幕从「已经显示了 a 的结果」开始，输入 ab。
// 在课程目录 lessons/remedial/r-6-suspense-concurrent 下运行：node examples/fallback-or-stale.mjs

import { mount, sleep, typeInto } from './dom.mjs';
import {
  createElement as h,
  startTransition,
  Suspense,
  use,
  useDeferredValue,
  useState,
} from 'react';

/** 每个关键词的请求 100 毫秒后回来，按关键词缓存 */
const cache = new Map();
function getSuggestions(query) {
  if (!cache.has(query)) {
    cache.set(query, new Promise((resolve) => setTimeout(() => resolve([`${query} 建议`]), 100)));
  }
  return cache.get(query);
}

function Suggestions({ query }) {
  return h(
    'ul',
    null,
    use(getSuggestions(query)).map((text) => h('li', { key: text }, text)),
  );
}

function Results({ query, resetKey }) {
  return h(
    Suspense,
    { key: resetKey, fallback: h('p', { className: 'fallback' }, '正在加载') },
    h(Suggestions, { query }),
  );
}

// region scenes
const scenes = {
  '① 紧急更新：列表直接用输入值': function Page() {
    const [query, setQuery] = useState('a');
    return [input(query, setQuery), h(Results, { key: 'r', query })];
  },
  '② 延后值：列表用 useDeferredValue 的值': function Page() {
    const [query, setQuery] = useState('a');
    const deferredQuery = useDeferredValue(query);
    return [input(query, setQuery), h(Results, { key: 'r', query: deferredQuery })];
  },
  '③ 过渡：setQuery 整个放进 startTransition': function Page() {
    const [query, setQuery] = useState('a');
    const onChange = (value) => startTransition(() => setQuery(value));
    return [input(query, onChange), h(Results, { key: 'r', query })];
  },
  '④ 延后值，但 Suspense 的 key 跟着关键词变': function Page() {
    const [query, setQuery] = useState('a');
    const deferredQuery = useDeferredValue(query);
    return [
      input(query, setQuery),
      h(Results, { key: 'r', query: deferredQuery, resetKey: deferredQuery }),
    ];
  },
};
// endregion scenes

function input(value, onChange) {
  return h('input', { key: 'i', value, onChange: (event) => onChange(event.target.value) });
}

/** 把页面描述成一行字：输入框的值、占位在不在、列表是否被藏起来 */
function describe(container) {
  const value = container.querySelector('input').value;
  const fallback = container.querySelector('.fallback');
  const list = container.querySelector('ul');
  const listText = list ? `列表「${list.textContent}」` : '没有列表';
  const hidden = list && list.style.display === 'none' ? '（被 display: none 藏起来）' : '';
  return `输入框「${value}」，${fallback ? '显示占位「正在加载」，' : ''}${listText}${hidden}`;
}

for (const [title, Page] of Object.entries(scenes)) {
  cache.clear();
  const { container, unmount } = mount(h(Page));
  await sleep(500); // a 的结果显示出来（React 显示挂起的内容最快 300 毫秒一次，这里多等一会儿）
  console.log(title);
  typeInto(container.querySelector('input'), 'ab');
  await sleep(10);
  console.log(`   输入 ab 后 10 毫秒：${describe(container)}`);
  await sleep(500);
  console.log(`   ab 的数据到了以后：${describe(container)}`);
  unmount();
}

// region initial-value
console.log("⑤ 首次渲染：useDeferredValue(query) 和 useDeferredValue(query, '')");
for (const initialValue of [undefined, '']) {
  cache.clear();
  function Page() {
    const deferredQuery = useDeferredValue('react', initialValue);
    return h(
      Suspense,
      { fallback: h('p', null, '正在加载') },
      deferredQuery === ''
        ? h('p', null, '（还没有结果）')
        : h(Suggestions, { query: deferredQuery }),
    );
  }
  const { container, unmount } = mount(h(Page));
  await sleep(10);
  const label = initialValue === undefined ? '不传初始值' : "初始值为 ''";
  console.log(`   ${label}，挂载后 10 毫秒：${container.textContent}`);
  await sleep(500);
  console.log(`   ${label}，数据到了以后：${container.textContent}`);
  unmount();
}
// endregion initial-value
