// 原理部分的五幕：批处理、相同的值、父子渲染、位置和 key、StrictMode。
// 在课程目录 lessons/remedial/r-3-rendering-reconciliation 下运行：node examples/principles.mjs

import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createElement as h, StrictMode } from 'react';
import { runnerImport } from 'vite';

const { window } = new JSDOM('<!doctype html><body></body>');
globalThis.window = window;
globalThis.document = window.document;
// react-dom 加载时会检查页面支持哪些事件，要等 document 准备好再加载它
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');

// 示例组件是 .tsx，借 Vite 转成 Node 能运行的代码再导入
const entry = fileURLToPath(new URL('principles/index.tsx', import.meta.url));
const { module: scenes } = await runnerImport(entry, { configFile: false, logLevel: 'error' });

async function mount(element, strict = false) {
  const container = window.document.createElement('div');
  const root = createRoot(container);
  const wrap = (next) => (strict ? h(StrictMode, null, next) : next);
  flushSync(() => root.render(wrap(element)));
  await sleep(20);
  return {
    container,
    async click(label) {
      [...container.querySelectorAll('button')].find((b) => b.textContent.includes(label)).click();
      await sleep(20);
    },
    async rerender(next) {
      flushSync(() => root.render(wrap(next)));
      await sleep(20);
    },
    unmount: () => root.unmount(),
  };
}

console.log('① 批处理：每个按钮点一次，组件渲染几次');
{
  const page = await mount(h(scenes.Batching));
  scenes.takeTrace();
  for (const label of ['同一个事件里', '定时器回调里', '用 flushSync 隔开']) {
    await page.click(label);
    console.log(`   ${label}：${scenes.takeTrace().length} 次`);
  }
  page.unmount();
}

console.log('①-b 有 await 时：每个按钮点一次，组件渲染几次');
{
  const page = await mount(h(scenes.AwaitBatching));
  scenes.takeTrace();
  for (const label of [
    '点击里 await 三次已完成的 Promise',
    '点击里 await 一个 10 毫秒的定时器',
    '定时器回调里 await 一次已完成的 Promise',
  ]) {
    await page.click(label);
    await sleep(30);
    console.log(`   ${label}：${scenes.takeTrace().length} 次`);
  }
  page.unmount();
}

console.log('② 相同的值：每个按钮点一次，组件渲染几次');
{
  const page = await mount(h(scenes.SameValue));
  scenes.takeTrace();
  for (const label of ['传回同一个对象', '传一个内容相同的新对象']) {
    await page.click(label);
    console.log(`   ${label}：${scenes.takeTrace().length} 次`);
  }
  page.unmount();
}

console.log('③ 父组件渲染：点两次「父组件 +1」');
{
  const page = await mount(h(scenes.Parent));
  scenes.takeTrace();
  await page.click('父组件 +1');
  await page.click('父组件 +1');
  console.log(`   ${scenes.takeTrace().join('、')}`);
  page.unmount();
}

console.log('④ 位置和 key：先把计数点到 3，再切换 flag，看计数还在不在');
for (const name of ['SamePosition', 'WrapperChanged', 'KeyChanged']) {
  const page = await mount(h(scenes[name], { flag: true }));
  for (let i = 0; i < 3; i += 1) await page.click('甲');
  await page.rerender(h(scenes[name], { flag: false }));
  console.log(`   ${name}：切换后显示「${page.container.textContent}」`);
  page.unmount();
}

console.log('⑤ StrictMode：挂载，再把 room 从 a 改成 b');
for (const strict of [false, true]) {
  scenes.takeTrace(); // 丢掉上一次卸载时的记录
  const page = await mount(h(scenes.Strict, { room: 'a' }), strict);
  const mounted = scenes.takeTrace();
  await page.rerender(h(scenes.Strict, { room: 'b' }));
  const updated = scenes.takeTrace();
  console.log(`   ${strict ? '开 StrictMode' : '不开 StrictMode'}`);
  console.log(`     挂载：${mounted.join(' → ')}`);
  console.log(`     更新：${updated.join(' → ')}`);
  page.unmount();
}
