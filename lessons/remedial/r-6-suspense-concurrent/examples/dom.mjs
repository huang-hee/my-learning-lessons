// 示例共用：在 Node 里用 jsdom 准备浏览器环境，再加载 react-dom。
// react-dom 加载时就会检查有没有 DOM，所以必须先设置全局的 window 和 document，再导入它。

import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><body></body>');
globalThis.window = window;
globalThis.document = window.document;

const { createRoot } = await import('react-dom/client');

export { setTimeout as sleep } from 'node:timers/promises';

/** 渲染到一个新的容器里，返回容器和卸载函数 */
export function mount(element) {
  const container = window.document.createElement('div');
  window.document.body.append(container);
  const root = createRoot(container);
  root.render(element);
  return {
    container,
    unmount() {
      root.unmount();
      container.remove();
    },
  };
}

const setNativeValue = Object.getOwnPropertyDescriptor(
  window.HTMLInputElement.prototype,
  'value',
).set;

/** 模拟一次键盘输入：改输入框的值并派发 input 事件，React 把它当成离散的用户输入，给最高优先级 */
export function typeInto(input, value) {
  setNativeValue.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

/** 同步地占住主线程 ms 毫秒，模拟渲染很慢的组件 */
export function burn(ms) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // 什么也不做，只是不让出主线程
  }
}

/** 模拟一次鼠标点击 */
export function click(element) {
  element.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
}
