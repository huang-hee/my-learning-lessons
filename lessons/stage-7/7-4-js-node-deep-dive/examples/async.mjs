import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter, once } from 'node:events';
import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';

// #region q06
export async function q06() {
  async function query(trace, name) {
    trace.push(`start ${name}`);
    await turn();
    trace.push(`end ${name}`);
    return name;
  }

  const serial = [];
  await query(serial, 'travel');
  await query(serial, 'finance');

  const concurrent = [];
  const out = await Promise.all([query(concurrent, 'travel'), query(concurrent, 'finance')]);
  return { serial, concurrent, out };
}
// #endregion q06

// #region q07
export async function q07() {
  const release = Promise.withResolvers();
  const trace = [];
  const write = release.promise.then(() => trace.push('write committed'));
  try {
    await Promise.all([Promise.reject(Error('lookup failed')), write]);
  } catch {
    trace.push('batch rejected');
  }
  release.resolve();
  await write;
  return trace;
}
// #endregion q07

// #region q08
export async function q08() {
  const trace = [];
  const delayed = Promise.withResolvers();
  const unaware = delayed.promise.then(() => trace.push('unaware finished'));
  const controller = new AbortController();
  const aware = delay(60000, 'done', { signal: controller.signal }).catch((error) => {
    trace.push(error.name);
  });

  controller.abort();
  await aware;
  delayed.resolve();
  await unaware;
  return trace;
}
// #endregion q08

// #region q09
export async function q09() {
  const gate = Promise.withResolvers();
  const trace = [];
  const factories = [1, 2, 3].map((id) => async () => {
    trace.push(id);
    await gate.promise;
  });

  const alreadyStarted = factories.map((start) => start());
  const beforeAwait = [...trace];
  gate.resolve();
  await Promise.allSettled(alreadyStarted);
  return { beforeAwait, after: trace };
}
// #endregion q09

// #region q10
export async function q10() {
  const trace = [];
  async function close() {
    await Promise.resolve();
    trace.push('close failed');
    throw Error('close failed');
  }
  async function read() {
    try {
      throw Error('read failed');
    } finally {
      await close();
    }
  }
  await read().catch((error) => trace.push(error.message));
  return trace;
}
// #endregion q10

// #region q11
export async function q11() {
  const worker = new Worker(
    `
    const { isMainThread, parentPort } = require('node:worker_threads');
    let sum = 0;
    for (let i = 1; i <= 100000; i++) sum += i;
    parentPort.postMessage({ workerIsMain: isMainThread, sum });
  `,
    { eval: true },
  );

  try {
    const [message] = await once(worker, 'message');
    return message;
  } finally {
    await worker.terminate();
  }
}
// #endregion q11

// #region q12
export async function q12() {
  const context = new AsyncLocalStorage();
  const bus = new EventEmitter();
  const within = await Promise.all(
    ['A', 'B'].map((id) =>
      context.run(id, async () => {
        await turn();
        return context.getStore();
      }),
    ),
  );
  const callbacks = [];
  context.run('A', () => {
    bus.once('audit', () => callbacks.push(context.getStore() ?? '无上下文'));
    bus.once(
      'audit',
      AsyncLocalStorage.bind(() => callbacks.push(context.getStore())),
    );
  });
  bus.emit('audit');
  return { within, callbacks };
}
// #endregion q12
