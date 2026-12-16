// Context 的重渲染范围：同一组组件，换几种 Context 的组织方式，看一次更新里谁重新渲染了。
// 在课程目录 lessons/remedial/r-5-state-placement 下运行：node examples/context-scope.mjs

import { JSDOM } from 'jsdom';
import { act, createContext, createElement as h, useContext, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';

const { window } = new JSDOM('<!doctype html><div id="root"></div>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true; // 让 act 同步执行完更新再返回

let rendered = [];
let api; // Provider 把改状态的函数放在这里，示例从外面调用

/** 一个读 Context 的组件：每次渲染记下自己的名字，显示 read() 读到的值。 */
function consumer(name, read) {
  return function Consumer() {
    rendered.push(name);
    return String(read() ?? '');
  };
}

/** 渲染一棵树，执行一次更新，返回这次更新里渲染过的组件。 */
function scene(tree, update) {
  const root = createRoot(window.document.createElement('div'));
  act(() => root.render(tree));
  rendered = [];
  act(update);
  act(() => root.unmount());
  return rendered.join('、') || '（没有）';
}

// region single
// ① 一个 Context 装下全部状态和操作，value 用 useMemo 包好
const All = createContext(null);
function AllProvider({ children }) {
  const [query, setQuery] = useState('');
  const [unread, setUnread] = useState(6);
  const value = useMemo(() => ({ query, unread, setQuery, setUnread }), [query, unread]);
  api = value;
  return h(All.Provider, { value }, children);
}
const SearchA = consumer('搜索框', () => useContext(All).query);
const BadgeA = consumer('未读数', () => useContext(All).unread);
const ToolbarA = consumer('工具栏', () => typeof useContext(All).setUnread); // 只用操作
// endregion single

// region split-unstable
// ② 拆成两个 Context，但搜索词那个的 value 每次渲染都是新对象
const QueryB = createContext(null);
const UnreadB = createContext(0);
function SplitProvider({ children }) {
  const [query, setQuery] = useState('');
  const [unread, setUnread] = useState(6);
  api = { setQuery, setUnread };
  return h(
    UnreadB.Provider,
    { value: unread },
    h(QueryB.Provider, { value: { query, setQuery } }, children),
  );
}
const SearchB = consumer('搜索框', () => useContext(QueryB).query);
const BadgeB = consumer('未读数', () => useContext(UnreadB));
// endregion split-unstable

// region split-stable
// ③ 拆开，每个 value 只在自己的数据变了时才换；操作单独一个 Context，value 永远不变
const QueryC = createContext('');
const UnreadC = createContext(0);
const ActionsC = createContext(null);
function StableProvider({ children }) {
  const [query, setQuery] = useState('');
  const [unread, setUnread] = useState(6);
  const actions = useMemo(() => ({ setQuery, setUnread }), []);
  api = actions;
  return h(
    ActionsC.Provider,
    { value: actions },
    h(UnreadC.Provider, { value: unread }, h(QueryC.Provider, { value: query }, children)),
  );
}
const SearchC = consumer('搜索框', () => useContext(QueryC));
const BadgeC = consumer('未读数', () => useContext(UnreadC));
const ToolbarC = consumer('工具栏', () => typeof useContext(ActionsC).setUnread);
// endregion split-stable

// region children
// ④ Provider 自己写出子组件，而不是渲染传进来的 children
const Footer = consumer('页脚', () => '没有用到任何 Context');
function InlineProvider() {
  const [query, setQuery] = useState('');
  api = { setQuery };
  return h(QueryC.Provider, { value: query }, h(SearchC), h(Footer));
}
// endregion children

const tree = (Provider, ...children) => h(Provider, null, ...children.map((C) => h(C)));
console.log(
  '① 一个 Context：改搜索词，渲染了：' +
    scene(tree(AllProvider, SearchA, BadgeA, ToolbarA), () => api.setQuery('周')),
);
console.log(
  '② 拆开但 value 是新对象：改未读数，渲染了：' +
    scene(tree(SplitProvider, SearchB, BadgeB), () => api.setUnread(7)),
);
console.log(
  '③ 拆开且 value 稳定：改搜索词，渲染了：' +
    scene(tree(StableProvider, SearchC, BadgeC, ToolbarC), () => api.setQuery('周')),
);
console.log(
  '④ Provider 里直接写子组件：改搜索词，渲染了：' +
    scene(h(InlineProvider), () => api.setQuery('周')),
);
console.log(
  '   同样的组件作为 children 传进来：改搜索词，渲染了：' +
    scene(tree(StableProvider, SearchC, Footer), () => api.setQuery('周')),
);
