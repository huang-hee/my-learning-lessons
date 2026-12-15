// 过期闭包和「用 state 判断是否正在请求」两个坑：在 Node 里用 jsdom 渲染真实的 React 组件，打印每一片到达后的页面。
// 在课程目录 lessons/stage-1/1-7-minimal-chat 下运行：node examples/react-closures.mjs

import { JSDOM } from 'jsdom';
import { setTimeout as sleep } from 'node:timers/promises';
import { createElement, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

const { window } = new JSDOM('<!doctype html><div id="root"></div>');
globalThis.window = window;
globalThis.document = window.document;

/** 渲染一个组件，返回最新一次渲染拿到的 Hook 返回值和页面文字。 */
async function mount(useHook) {
  const latest = {};
  function Probe() {
    Object.assign(latest, useHook());
    return createElement('p', null, latest.view);
  }
  const container = window.document.createElement('div');
  const root = createRoot(container);
  root.render(createElement(Probe));
  await sleep(10); // 等 React 完成渲染
  return { latest, text: () => container.textContent || '（空）', root };
}

/** 模拟下一片数据到达：每 20 毫秒一片，两片之间 React 有时间重新渲染。 */
const nextChunk = () => sleep(20);

// region stale-text
function useReplyText(mode) {
  const [text, setText] = useState('');
  async function receive(pieces) {
    for (const piece of pieces) {
      await nextChunk();
      if (mode === 'stale')
        setText(text + piece); // text 是调用 receive 那一刻的值，一直是 ''
      else setText((current) => current + piece); // 函数式更新：React 把最新的值传进来
    }
  }
  return { receive, view: text };
}
// endregion stale-text

// region stale-list
function useMessages() {
  const [messages, setMessages] = useState([]);
  async function send(question, pieces) {
    const reply = { id: 'reply', content: '' };
    setMessages([...messages, { id: 'question', content: question }, reply]);
    for (const piece of pieces) {
      await nextChunk();
      // messages 是发送那一刻的列表，那时还没有这一问一答
      setMessages(
        messages.map((m) => (m.id === reply.id ? { ...m, content: m.content + piece } : m)),
      );
    }
  }
  return { send, view: messages.map((m) => `「${m.content}」`).join('') };
}
// endregion stale-list

// region guard
function useSender(mode) {
  const [status, setStatus] = useState('idle');
  const inFlight = useRef(false);
  const [requests, setRequests] = useState(0);
  function send() {
    if (mode === 'state' ? status === 'streaming' : inFlight.current) return;
    inFlight.current = true;
    setStatus('streaming');
    setRequests((count) => count + 1); // 代表发出了一个请求
  }
  return { send, view: `发出的请求：${requests} 个` };
}
// endregion guard

async function receiveScene(title, mode) {
  console.log(title);
  const { latest, text, root } = await mount(() => useReplyText(mode));
  void latest.receive(['一', '二', '三']);
  for (let i = 1; i <= 3; i += 1) {
    await sleep(i === 1 ? 30 : 20); // 每一片到达 10 毫秒后看一眼页面
    console.log(`   第 ${i} 片到达后，页面上：${text()}`);
  }
  root.unmount();
}

await receiveScene('① setText(text + piece)', 'stale');
await receiveScene('② setText((current) => current + piece)', 'fresh');

console.log('③ setMessages(messages.map(...))，messages 来自发送那一刻');
{
  const { latest, text, root } = await mount(useMessages);
  void latest.send('你好', ['一', '二']);
  await sleep(10);
  console.log(`   发送后，页面上：${text()}`);
  await sleep(20);
  console.log(`   第 1 片到达后，页面上：${text()}`);
  await sleep(20);
  root.unmount();
}

for (const mode of ['state', 'ref']) {
  const { latest, text, root } = await mount(() => useSender(mode));
  latest.send(); // 同一次点击里连续调用两次，比如双击
  latest.send();
  await sleep(10);
  const label = mode === 'state' ? '④ 用 status 判断' : '⑤ 用 ref 判断';
  console.log(`${label}，同一次事件里调用两次 send：${text()}`);
  root.unmount();
}
