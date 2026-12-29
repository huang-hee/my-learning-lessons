import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer, get } from 'node:http';
import { join } from 'node:path';
import { getHeapSnapshot, getHeapStatistics } from 'node:v8';
import { MessageChannel } from 'node:worker_threads';
import { pathTo } from './heap-path.mjs';

const modules = join(import.meta.dirname, 'modules');
const run = (options, script, argument) =>
  spawnSync(process.execPath, [...options, join(modules, script), argument], { encoding: 'utf8' });

// #region q14
export async function q14() {
  /** 按约定导出：write 返回 false 就停，等 drain 再写。返回一秒内发出去几块 */
  async function exportAll(chunk) {
    const TOTAL = 50;
    let sent = 0;
    const finished = Promise.withResolvers();
    const server = createServer((_request, response) => {
      const next = () => {
        while (sent < TOTAL) {
          sent += 1;
          if (!response.write(chunk)) return;
        }
        response.end();
      };
      response.on('drain', next);
      response.on('finish', finished.resolve);
      next();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    get(`http://127.0.0.1:${server.address().port}`, (response) => response.resume()).on(
      'error',
      () => {},
    );
    const timer = setTimeout(finished.resolve, 1000);
    await finished.promise;
    clearTimeout(timer);
    server.closeAllConnections();
    server.close();
    return `${TOTAL} 块里发了 ${sent} 块`;
  }
  const text = '住'.repeat(30_000);
  return {
    直接写中文字符串: await exportAll(text),
    先转成Buffer: await exportAll(Buffer.from(text)),
  };
}
// #endregion q14

// #region q15
export function q15() {
  const bytes = Buffer.from('住宿');
  const chunks = [bytes.subarray(0, 4), bytes.subarray(4)];
  const decoder = new TextDecoder();
  return {
    每块各自解码: chunks.map((chunk) => chunk.toString()).join(''),
    用同一个解码器:
      chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join('') + decoder.decode(),
  };
}
// #endregion q15

// #region q16
export function q16() {
  const measure = (what) => JSON.parse(run([], 'measure.mjs', what).stdout);
  return { 一百万个小对象: measure('小对象'), '64 MB 的 Buffer': measure('Buffer') };
}
// #endregion q16

// #region q17
export function q17() {
  const collect = (argument) => {
    const lines = run(['--trace-gc'], 'garbage.mjs', argument).stdout.split('\n');
    const costs = (name) =>
      lines
        .filter((line) => line.includes(name))
        .map((line) => Number(/([\d.]+) \/ /.exec(line)?.[1]));
    const describe = (list) =>
      `${list.length} 次，共 ${Math.round(list.reduce((sum, cost) => sum + cost, 0))} 毫秒`;
    return { 新生代回收: describe(costs('Scavenge')), 老生代回收: describe(costs('Mark-Compact')) };
  };
  return { 用完就丢: collect('drop'), 全部留着: collect('keep') };
}
// #endregion q17

// #region q18
class RunRecord {
  constructor(id) {
    this.id = id;
    this.steps = Array.from({ length: 2000 }, (_, index) => ({ index, text: `第 ${index} 步` }));
  }
}
const listeners = new Map();

/** 任务早就结束了，回调还在 Map 里。它只用到 id，抓住的却是整个 record */
function finishTask(id) {
  const record = new RunRecord(id);
  listeners.set(id, () => record.id);
}
/** 只把要用的那个值带进回调 */
function finishTaskKeepingId(record) {
  const { id } = record;
  listeners.set(id, () => id);
}

export async function q18() {
  finishTask('run-18');
  const kept = await pathTo(getHeapSnapshot(), 'RunRecord');
  listeners.clear();
  finishTaskKeepingId(new RunRecord('run-19'));
  const released = await pathTo(getHeapSnapshot(), 'RunRecord');
  return { 回调用record的id: kept, 回调只用id: released ?? '找不到 RunRecord，已经回收' };
}
// #endregion q18

// #region q19
export async function q19() {
  const source = Buffer.alloc(4096, 'A');
  const view = source.subarray(0, 1);
  const copy = Buffer.from(view);
  const alone = Buffer.alloc(1);
  view.copy(alone);
  source[0] = 'B'.charCodeAt(0);

  const { port1, port2 } = new MessageChannel();
  const message = once(port2, 'message');
  const whole = new Uint8Array(4096);
  port1.postMessage(whole.buffer, [whole.buffer]);
  const [received] = await message;
  port1.close();
  return {
    改了原文之后: { 视图: view.toString(), 复制: copy.toString() },
    这一个字节背后的整块内存: {
      视图: view.buffer.byteLength,
      'Buffer.from 复制': copy.buffer.byteLength,
      'Buffer.alloc 再复制': alone.buffer.byteLength,
    },
    转移之后: { 发送方: whole.byteLength, 接收方: received.byteLength },
  };
}
// #endregion q19

// #region q20
export async function q20() {
  const small = ['--max-old-space-size=32'];
  const heap = run(small, 'grow.mjs', '堆里');
  const outside = run(small, 'grow.mjs', '堆外');

  const child = spawn(process.execPath, [join(modules, 'grow.mjs'), '等着被杀']);
  let errors = '';
  child.stderr.on('data', (chunk) => (errors += chunk));
  await once(child.stdout, 'data');
  child.kill('SIGKILL');
  const [, signal] = await once(child, 'exit');
  return {
    堆写满: `${heap.signal ?? `退出码 ${heap.status}`}，${/JavaScript heap out of memory/.exec(heap.stderr)?.[0]}`,
    堆外写100MB: outside.stdout.trim(),
    被系统杀掉: `${signal}，${errors === '' ? '自己没有留下任何日志' : errors}`,
    这台机器默认的堆上限: `${Math.round(getHeapStatistics().heap_size_limit / 1024 / 1024)} MB`,
  };
}
// #endregion q20
