import { EventEmitter, once } from 'node:events';
import { memoryUsage } from 'node:process';
import { Writable } from 'node:stream';
import { setImmediate as turn } from 'node:timers/promises';
import { MessageChannel } from 'node:worker_threads';

// #region q13
export async function q13() {
  const release = Promise.withResolvers();
  const received = [];
  const sink = new Writable({
    highWaterMark: 1,
    write(chunk, _encoding, callback) {
      received.push(chunk.toString());
      void release.promise.then(() => callback());
    },
  });
  const acceptedMore = sink.write('a');
  const drain = once(sink, 'drain');
  const beforeDrain = [...received];
  release.resolve();
  await drain;
  const finish = once(sink, 'finish');
  sink.end('b');
  await finish;
  const interrupted = new Writable({ highWaterMark: 1, write() {} });
  interrupted.write('a');
  const controller = new AbortController();
  let drained = false;
  const interruptedDrain = once(interrupted, 'drain', { signal: controller.signal }).then(
    () => {
      drained = true;
    },
    (error) => error.name,
  );
  const closed = once(interrupted, 'close');
  interrupted.destroy();
  await closed;
  await turn();
  const prematureClose = { drained, drainListeners: interrupted.listenerCount('drain') };
  controller.abort();
  await interruptedDrain;

  return { acceptedMore, beforeDrain, received, prematureClose };
}
// #endregion q13

// #region q14
export function q14() {
  const input = Buffer.from('住');
  const chunks = [input.subarray(0, 1), input.subarray(1)];
  const perChunk = chunks.map((chunk) => chunk.toString('utf8')).join('');

  const decoder = new TextDecoder();
  const streamed = chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join('');
  return { perChunk, streamed: streamed + decoder.decode() };
}
// #endregion q14

// #region q15
export async function q15() {
  const bus = new EventEmitter();
  const controller = new AbortController();
  const pending = once(bus, 'reply', { signal: controller.signal });
  const before = bus.listenerCount('reply');
  controller.abort();
  const outcome = await pending.catch((error) => error.name);
  const aborted = { before, outcome, after: bus.listenerCount('reply') };

  const first = once(bus, 'reply');
  const timeout = await Promise.race([first, turn('外层超时')]);
  const retained = bus.listenerCount('reply');
  const second = once(bus, 'reply');
  bus.emit('reply', '请求 A 的响应');
  const replies = (await Promise.all([first, second])).map(([reply]) => reply);
  return { aborted, raced: { timeout, retained, replies } };
}
// #endregion q15

// #region q16
export function q16() {
  const before = memoryUsage();
  const bytes = Buffer.alloc(8 * 1024 * 1024, 1);
  const after = memoryUsage();
  const inMiB = (key) => Math.round((after[key] - before[key]) / 1024 / 1024);
  return {
    allocated: bytes.byteLength,
    heapUsedMiB: inMiB('heapUsed'),
    arrayBuffersMiB: inMiB('arrayBuffers'),
    externalMiB: inMiB('external'),
    rssMiB: inMiB('rss'),
  };
}
// #endregion q16

// #region q17
export function q17() {
  const cache = new Map();
  let request = { evidence: 'travel 第 2 版' };

  // 清掉 request 以后，回调仍然握着同一个对象。
  const captured = request;
  cache.set('run-17', () => captured.evidence);
  request = null;
  const before = cache.get('run-17')();
  cache.delete('run-17');
  return { localCleared: request === null, before, retainedEntries: cache.size };
}
// #endregion q17

// #region q18
export function q18() {
  const metadata = new WeakMap();
  const row = { id: 'expense-policy' };
  metadata.set(row, '第 2 版');
  return {
    sameObject: metadata.get(row),
    sameId: metadata.get({ id: row.id }) ?? 'miss',
    iterable: typeof metadata[Symbol.iterator] === 'function',
  };
}
// #endregion q18

// #region q19
export function q19() {
  const source = Buffer.alloc(4096, 65);
  const view = source.subarray(0, 1);
  const copy = Buffer.from(view);
  source[0] = 66;
  return {
    view: view.toString(),
    copy: copy.toString(),
    viewBytes: view.byteLength,
    viewBackingBytes: view.buffer.byteLength,
  };
}
// #endregion q19

// #region q20
export async function q20() {
  const { port1, port2 } = new MessageChannel();
  try {
    const source = new ArrayBuffer(4);
    const alias = new Uint8Array(source);
    alias[0] = 65;
    const message = once(port2, 'message');
    port1.postMessage(source, [source]);
    const [received] = await message;
    return {
      sender: source.byteLength,
      alias: alias.byteLength,
      receiver: received.byteLength,
      firstByte: new Uint8Array(received)[0],
    };
  } finally {
    port1.close();
    port2.close();
  }
}
// #endregion q20
