// 用假的 window.__TAURI__ 运行 bridge.js，看它发出的调用和对消息的处理。由 grade.rs 启动。
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const calls = [];
const listeners = new Map();

class Channel {
  onmessage = () => {};
}

globalThis.window = {
  __TAURI__: {
    core: {
      Channel,
      invoke: async (command, args) => {
        calls.push({ command, args });
        return `${command} 的结果`;
      },
    },
    event: {
      listen: async (name, handler) => {
        listeners.set(name, handler);
        return () => listeners.delete(name);
      },
    },
  },
};

function fail(problem, expected, actual) {
  const show = (value) => (typeof value === 'string' ? value : JSON.stringify(value));
  console.error(`${problem}\n期望：${show(expected)}\n实际：${show(actual)}`);
  process.exit(1);
}

function same(actual, expected, problem) {
  if (!isDeepStrictEqual(actual, expected)) fail(problem, expected, actual ?? '没有收到');
}

async function call(name, ...args) {
  const run = bridge[name];
  if (typeof run !== 'function') fail(`bridge.js 没有导出 ${name}`, `函数 ${name}`, typeof run);
  calls.length = 0;
  try {
    return await run(...args);
  } catch (error) {
    fail(`bridge.js 的 ${name} 抛出了错误`, '正常完成', String(error));
  }
}

let bridge;
try {
  bridge = await import(pathToFileURL(process.argv[2]));
} catch (error) {
  fail('bridge.js 加载失败', '能作为模块加载', String(error));
}

const target = { library: 'travel', document: 'expense-policy', version: 2 };

same(
  { result: await call('readPolicy', 'travel', 'expense-policy', 2), ...calls[0] },
  { result: 'read_policy 的结果', command: 'read_policy', args: target },
  'readPolicy 发出的调用不对',
);

await call('readingHistory');
same(calls[0]?.command, 'reading_history', 'readingHistory 调用的命令不对');

const received = [];
await call('explainPolicy', { runId: 'run-1', ...target }, (event) => received.push(event.text));
const { onEvent, ...sent } = calls[0]?.args ?? {};
same(calls[0]?.command, 'explain_policy', 'explainPolicy 调用的命令不对');
same(sent, { runId: 'run-1', ...target }, 'explainPolicy 的参数名或值不对');
if (!(onEvent instanceof Channel)) fail('onEvent 传错了', 'Tauri 的 Channel', typeof onEvent);
onEvent.onmessage({ type: 'delta', text: '每晚' });
onEvent.onmessage({ type: 'delta', text: '650 元' });
same(received, ['每晚', '650 元'], 'Channel 收到的消息没有逐条转交');

await call('stopExplaining', 'run-1');
same(calls[0]?.args, { runId: 'run-1' }, 'stopExplaining 的参数不对');

const seen = [];
const unlisten = await call('onPolicyRead', (entry) => seen.push(entry.version));
const handler = listeners.get('policy-read');
if (handler === undefined) fail('onPolicyRead 没有监听事件', '监听 policy-read', '没有监听');
handler({ event: 'policy-read', id: 1, payload: target });
same(seen, [2], 'onPolicyRead 应当只把 payload 交给调用方');
if (typeof unlisten !== 'function') {
  fail('onPolicyRead 没法取消', '返回取消监听的函数', typeof unlisten);
}
unlisten();
if (listeners.has('policy-read')) fail('取消监听没有生效', '不再监听', '仍在监听');
