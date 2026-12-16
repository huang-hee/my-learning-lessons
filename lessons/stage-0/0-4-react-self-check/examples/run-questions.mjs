// 运行自测题里的代码，打印每道题的实际结果。
// 在课程目录 lessons/stage-0/0-4-react-self-check 下运行：node examples/run-questions.mjs

import { setTimeout as sleep } from 'node:timers/promises';
import { format } from 'node:util';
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

/** 题目代码是 .tsx，借 Vite 转成 Node 能运行的代码再导入 */
async function load(name) {
  const path = fileURLToPath(new URL(`questions/${name}`, import.meta.url));
  return (await runnerImport(path, { configFile: false, logLevel: 'error' })).module;
}

/** 挂载组件（默认不开 StrictMode），返回操作页面的方法 */
async function mount(element, { strict = false } = {}) {
  const container = window.document.createElement('div');
  const root = createRoot(container);
  flushSync(() => root.render(strict ? h(StrictMode, null, element) : element));
  await sleep(30);
  return {
    text: () => container.textContent,
    input: () => container.querySelector('input'),
    rerender: async (next) => {
      flushSync(() => root.render(strict ? h(StrictMode, null, next) : next));
      await sleep(30);
    },
    async click(times = 1) {
      for (let i = 0; i < times; i += 1) {
        container.querySelector('button').click();
        await sleep(30);
      }
    },
    async type(text) {
      const input = container.querySelector('input');
      for (const char of text) {
        // 用原生 setter 改值再派发 input 事件，React 才会认为用户输入了内容
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(
          input,
          input.value + char,
        );
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
        await sleep(30);
      }
    },
    unmount: () => root.unmount(),
  };
}

// 收集 React 在控制台打印的错误和警告，只取第一行
const errors = [];
const original = { error: console.error, warn: console.warn };
const collect = (...args) => errors.push(format(...args).split('\n')[0]);
console.error = collect;
console.warn = collect;

{
  const { Counter } = await load('q01.tsx');
  const page = await mount(h(Counter));
  await page.click();
  console.log(`第 1 题：点一次后按钮上显示 ${page.text()}`);
  page.unmount();
}
{
  const { Page, clearTrace, traced } = await load('q02.tsx');
  const page = await mount(h(Page));
  clearTrace();
  await page.click();
  console.log(`第 2 题：点一次「切换宽度」，重新渲染的组件：${traced().join('、') || '（没有）'}`);
  page.unmount();
}
{
  const { SaveButton, clearTrace, traced } = await load('q03.tsx');
  const page = await mount(h(SaveButton));
  clearTrace();
  await page.click();
  await sleep(50);
  console.log(
    `第 3 题：点一次「保存」，SaveButton 渲染 ${traced().length} 次，最后显示「${page.text()}」`,
  );
  page.unmount();
}
{
  const { NoteForm } = await load('q04.tsx');
  const page = await mount(h(NoteForm));
  await page.type('你好');
  await page.click();
  const input = page.input();
  console.log(
    `第 4 题：切换身份后输入框的值是「${input.value}」，占位文字是「${input.placeholder}」`,
  );
  page.unmount();
}
{
  const { Waiting } = await load('q05.tsx');
  const page = await mount(h(Waiting));
  await sleep(5100);
  console.log(`第 5 题：5 秒后显示「${page.text()}」`);
  page.unmount();
}
{
  const { ChatRoom, traced } = await load('q06.tsx');
  const page = await mount(h(ChatRoom, { roomId: 'a' }), { strict: true });
  await page.rerender(h(ChatRoom, { roomId: 'b' }));
  console.log(`第 6 题（开发模式 + StrictMode）：${traced().join(' → ')}`);
  page.unmount();
}
{
  const { useSearch } = await load('q07.ts');
  function Search({ query }) {
    return h('p', null, useSearch(query).join(''));
  }
  const page = await mount(h(Search, { query: 'a' }));
  await page.rerender(h(Search, { query: 'ag' }));
  await sleep(150);
  console.log(`第 7 题：关键词已经是「ag」，页面上显示 ${page.text()}`);
  page.unmount();
}
{
  const { UnreadBadge } = await load('q09.tsx');
  const messages = [{ id: '1', read: false }];
  const page = await mount(h(UnreadBadge, { messages }));
  await page.rerender(h(UnreadBadge, { messages: [...messages, { id: '2', read: false }] }));
  console.log(`第 9 题：传进两条未读后，徽标显示 ${page.text()}`);
  page.unmount();
}
{
  const { App, clearTrace, traced } = await load('q10.tsx');
  const page = await mount(h(App));
  clearTrace();
  await page.click();
  console.log(`第 10 题：切换深色后，Avatar 渲染 ${traced().length} 次`);
  page.unmount();
}
{
  const { InboxSummary } = await load('q11.tsx');
  errors.length = 0;
  try {
    const page = await mount(h(InboxSummary));
    console.log(`第 11 题：页面显示「${page.text()}」`);
    page.unmount();
  } catch (error) {
    console.log(`第 11 题：渲染抛出 ${error.message.split('\n')[0]}`);
  }
  console.log(`         控制台：${[...new Set(errors)].join(' | ')}`);
}
{
  const { SearchPanel, traced } = await load('q12.tsx');
  errors.length = 0;
  const page = await mount(h(SearchPanel));
  await sleep(500);
  console.log(
    `第 12 题：0.5 秒后页面显示「${page.text()}」，fetchSuggestions 被调用 ${traced().length} 次`,
  );
  console.log(`         控制台：${[...new Set(errors)].join(' | ') || '（没有）'}`);
  page.unmount();
}
{
  const { SearchPage, SearchPageWithMemo, clearTrace, traced } = await load('q13.tsx');
  for (const [label, Page] of [
    ['题目的写法', SearchPage],
    ['用 memo 包住 SlowList', SearchPageWithMemo],
  ]) {
    const page = await mount(h(Page));
    clearTrace();
    await page.type('r');
    console.log(
      `第 13 题：${label}，打一个字 r，SlowList 每次渲染拿到的 query：${JSON.stringify(traced())}`,
    );
    page.unmount();
  }
}
{
  const { ConversationList, clearTrace, traced } = await load('q14.tsx');
  const page = await mount(h(ConversationList, { titles: ['周报', '面试', '旅行'] }));
  clearTrace();
  await page.type('a');
  console.log(`第 14 题：输入框打一个字，3 个 Row 一共渲染 ${traced().length} 次`);
  page.unmount();
}
{
  const { InboxPage, InboxPageMoved, clearTrace, traced } = await load('q15.tsx');
  for (const [label, Page] of [
    ['原来的写法', InboxPage],
    ['把备注挪进 NoteBox', InboxPageMoved],
  ]) {
    const page = await mount(h(Page, { titles: ['周报', '面试'] }));
    clearTrace();
    await page.type('abc');
    console.log(`第 15 题：${label}，打 3 个字，ConversationList 渲染 ${traced().length} 次`);
    page.unmount();
  }
}
Object.assign(console, original);
