// memo 什么时候没用：在 Node 里用 jsdom 渲染真实的 React 组件，父组件重新渲染 3 次，数 memo 子组件渲染了几次。
// 在课程目录 lessons/remedial/r-7-react-profiling 下运行：node examples/memo-cases.mjs

import { JSDOM } from 'jsdom';
import { createContext, createElement as h, memo, useCallback, useContext, useMemo } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

const { window } = new JSDOM('<!doctype html><div id="root"></div>');
globalThis.window = window;
globalThis.document = window.document;

let childRenders = 0;
/** 被测的子组件：用 memo 包住，每次真的渲染都计一次 */
const Child = memo(function Child() {
  childRenders += 1;
  return h('span', null, 'child');
});

/** 挂载父组件，再让它重新渲染 3 次（每次 tick 不同），返回子组件在这 3 次里渲染了几次。 */
function count(Parent) {
  const root = createRoot(window.document.createElement('div'));
  flushSync(() => root.render(h(Parent, { tick: 0 })));
  childRenders = 0;
  for (const tick of [1, 2, 3]) flushSync(() => root.render(h(Parent, { tick })));
  root.unmount();
  return childRenders;
}

function scene(title, Parent) {
  console.log(`${title}：父组件渲染 3 次，子组件渲染 ${count(Parent)} 次`);
}

// region props
const RED = { color: 'red' };
scene('① props 每次是新对象', () => h(Child, { style: { color: 'red' } }));
scene('   对象提到组件外', () => h(Child, { style: RED }));
scene('② props 每次是新函数', () => h(Child, { onPick: () => {} }));
scene('   用 useCallback 固定', () => h(Child, { onPick: useCallback(() => {}, []) }));
// endregion props

// region children
const Avatar = () => h('img', { alt: '' });
scene('③ children 每次是新元素', () => h(Child, null, h(Avatar)));
scene('   元素用 useMemo 固定', () =>
  h(
    Child,
    null,
    useMemo(() => h(Avatar), []),
  ),
);
// endregion children

// region context
const UserContext = createContext(null);
const Reader = memo(function Reader() {
  useContext(UserContext);
  childRenders += 1;
  return null;
});
scene('④ 读了 Context，value 每次是新对象', () =>
  h(UserContext.Provider, { value: { name: '小王' } }, h(Reader)),
);
const USER = { name: '小王' };
scene('   value 保持同一个对象', () => h(UserContext.Provider, { value: USER }, h(Reader)));
// endregion context
