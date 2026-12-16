// 把 src/scenarios/ 里的 5 个场景各渲染一遍，分别在不开和开 StrictMode 时数渲染、挂载次数。
// 在课程目录 lessons/remedial/r-3-rendering-reconciliation 下运行：node examples/count-renders.mjs

import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { createElement, StrictMode } from 'react';
import { runnerImport } from 'vite';

const { window } = new JSDOM('<!doctype html><body></body>');
globalThis.window = window;
globalThis.document = window.document;
// react-dom 加载时会检查页面支持哪些事件，要等 document 准备好再加载它
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');

// 场景是 .tsx 文件，借 Vite 转成 Node 能运行的代码再导入。全部从 index.ts 一次导入，
// 场景和计数器才是同一份模块，计数才对得上
const scenarios = fileURLToPath(new URL('../solution/src/scenarios/index.ts', import.meta.url));
const { module: s } = await runnerImport(scenarios, { configFile: false, logLevel: 'error' });
const log = s;
const {
  SaveDraft,
  PinButton,
  InlineHeader,
  ShellHeader,
  ModeSwitch,
  KeyedModeSwitch,
  FilteredList,
} = s;

// region harness
/** 挂载组件，等它稳定下来后把计数清零：之后数到的只是操作引起的渲染 */
async function mount(Component, strict) {
  const container = window.document.createElement('div');
  window.document.body.append(container);
  const root = createRoot(container);
  const element = createElement(Component);
  flushSync(() => root.render(strict ? createElement(StrictMode, null, element) : element));
  await sleep(30);
  log.resetCounts();
  return {
    click: (name) =>
      [...container.querySelectorAll('button')].find((b) => b.textContent === name).click(),
    type(text) {
      const input = container.querySelector('input');
      // 用原生 setter 改值再派发 input 事件，React 才会认为用户输入了内容
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(
        input,
        text,
      );
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    },
    async done() {
      await sleep(30); // 等异步保存返回、effect 执行完
      root.unmount();
      container.remove();
    },
  };
}
// endregion harness

const scenes = [
  [
    '① SaveDraft：点一次「保存」',
    SaveDraft,
    (page) => page.click('保存'),
    () => `SaveDraft 渲染 ${log.renderCount('SaveDraft')} 次`,
  ],
  [
    '② PinButton：连点三次「置顶」',
    PinButton,
    async (page) => {
      for (const label of ['置顶', '已置顶', '已置顶']) {
        page.click(label);
        await sleep(10);
      }
    },
    () => `PinButton 渲染 ${log.renderCount('PinButton')} 次`,
  ],
  [
    '③-a InlineHeader：点一次「置顶」',
    InlineHeader,
    (page) => page.click('置顶'),
    () => `Avatar 渲染 ${log.renderCount('Avatar')} 次`,
  ],
  [
    '③-b ShellHeader：点一次「置顶」',
    ShellHeader,
    (page) => page.click('置顶'),
    () => `Avatar 渲染 ${log.renderCount('Avatar')} 次`,
  ],
  [
    '④-a ModeSwitch：点两次「切换」',
    ModeSwitch,
    async (page) => {
      page.click('切换');
      await sleep(10);
      page.click('切换');
    },
    () => `DraftBox 新挂载 ${log.mountCount('DraftBox')} 次`,
  ],
  [
    '④-b KeyedModeSwitch：点两次「切换」',
    KeyedModeSwitch,
    async (page) => {
      page.click('切换');
      await sleep(10);
      page.click('切换');
    },
    () => `DraftBox 新挂载 ${log.mountCount('DraftBox')} 次`,
  ],
  [
    '⑤ FilteredList：输入一个字',
    FilteredList,
    (page) => page.type('r'),
    () => `FilteredList 渲染 ${log.renderCount('FilteredList')} 次`,
  ],
];

for (const [title, Component, act, describe] of scenes) {
  console.log(title);
  for (const strict of [false, true]) {
    const page = await mount(Component, strict);
    await act(page);
    await page.done();
    console.log(`   ${strict ? '开 StrictMode' : '不开 StrictMode'}：${describe()}`);
  }
}
