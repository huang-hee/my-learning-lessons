import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter, once } from 'node:events';
import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises';

// #region q08
export async function q08() {
  const trace = [];
  const gate = Promise.withResolvers();
  const write = gate.promise.then(() => trace.push('审计写进去了'));
  try {
    await Promise.all([Promise.reject(new Error('查询失败')), write]);
  } catch (error) {
    trace.push(`整批失败：${error.message}`);
  }
  gate.resolve();
  await write;
  return { 经过: trace };
}
// #endregion q08

// #region q09
export async function q09() {
  const trace = [];
  const controller = new AbortController();
  const gate = Promise.withResolvers();
  const ignores = gate.promise.then(() => trace.push('没接 signal 的那项照样做完'));
  const listens = delay(60_000, undefined, { signal: controller.signal }).catch((error) =>
    trace.push(`接了 signal 的那项停下：${error.name}`),
  );
  controller.abort();
  await listens;
  gate.resolve();
  await ignores;
  return { 经过: trace };
}
// #endregion q09

// #region q10
export async function q10() {
  const started = [];
  const queries = ['差旅', '财务', '人事'].map((name) => async () => {
    started.push(name);
    await turn();
  });

  const promises = queries.map((query) => query());
  const beforeLimiting = [...started];
  await Promise.all(promises);
  return { 还没开始限流就已经启动: beforeLimiting };
}
// #endregion q10

// #region q11
export async function q11() {
  async function read(close) {
    try {
      throw new Error('查询失败');
    } finally {
      await close();
    }
  }
  const closeFails = () => Promise.reject(new Error('关闭失败'));
  const messageOf = (promise) => promise.catch((error) => error.message);
  return {
    关闭也失败: await messageOf(read(closeFails)),
    关闭的错误另外记: await messageOf(read(() => closeFails().catch(() => {}))),
  };
}
// #endregion q11

// #region q12
export async function q12() {
  const context = new AsyncLocalStorage();
  const bus = new EventEmitter();
  const afterAwait = await Promise.all(
    ['A', 'B'].map((id) =>
      context.run(id, async () => {
        await turn();
        return context.getStore();
      }),
    ),
  );
  const seen = {};
  context.run('A', () => {
    bus.once('done', () => (seen.普通监听 = context.getStore() ?? '拿不到'));
    bus.once(
      'done',
      AsyncLocalStorage.bind(() => (seen.绑定过的监听 = context.getStore())),
    );
  });
  bus.emit('done');
  return { 各自await之后: afterAwait, 在外面触发事件: seen };
}
// #endregion q12

// #region q13
export async function q13() {
  const bus = new EventEmitter();
  for (let request = 0; request < 5; request += 1) {
    await Promise.race([once(bus, 'reply'), turn('超时')]);
  }
  const leaked = bus.listenerCount('reply');

  bus.removeAllListeners();
  for (let request = 0; request < 5; request += 1) {
    const controller = new AbortController();
    const reply = once(bus, 'reply', { signal: controller.signal }).catch(() => {});
    await Promise.race([reply, turn('超时')]);
    controller.abort();
    await reply;
  }
  return {
    只用race超时5次: `剩 ${leaked} 个监听器`,
    超时后abort5次: `剩 ${bus.listenerCount('reply')} 个监听器`,
  };
}
// #endregion q13
