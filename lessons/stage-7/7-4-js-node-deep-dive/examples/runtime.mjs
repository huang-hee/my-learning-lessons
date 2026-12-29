import { execFileSync, spawnSync } from 'node:child_process';
import { pbkdf2 } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { setImmediate as nextTurn, setTimeout as delay } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';

const modules = join(import.meta.dirname, 'modules');

function busy(milliseconds) {
  const until = performance.now() + milliseconds;
  while (performance.now() < until);
}

// #region q01
export async function q01() {
  const script = `
    process.nextTick(() => console.log('nextTick'));
    Promise.resolve().then(() => console.log('promise'));
    console.log('sync');
  `;
  const run = (type) =>
    execFileSync(process.execPath, [`--input-type=${type}`, '-e', script], { encoding: 'utf8' })
      .trim()
      .split('\n');

  const inReadFile = await new Promise((resolve) => {
    readFile(import.meta.filename, () => {
      const trace = [];
      setTimeout(() => resolve([...trace, 'timeout']), 0);
      setImmediate(() => trace.push('immediate'));
      process.nextTick(() => trace.push('nextTick'));
      void Promise.resolve().then(() => trace.push('promise'));
      trace.push('sync');
    });
  });
  return { 'CJS 顶层': run('commonjs'), 'ESM 顶层': run('module'), 'readFile 回调里': inReadFile };
}
// #endregion q01

// #region q02
export async function q02() {
  async function scan(yieldToLoop) {
    const trace = [];
    const heartbeat = nextTurn().then(() => trace.push('心跳'));
    for (let batch = 1; batch <= 3; batch += 1) {
      trace.push(`第 ${batch} 批`);
      await yieldToLoop();
    }
    await heartbeat;
    return trace;
  }
  return {
    'await Promise.resolve()': await scan(() => Promise.resolve()),
    'await setImmediate': await scan(() => nextTurn()),
  };
}
// #endregion q02

// #region q03
export async function q03() {
  async function measure(work) {
    const histogram = monitorEventLoopDelay({ resolution: 10 });
    histogram.enable();
    const before = performance.eventLoopUtilization();
    await delay(100);
    await work();
    await delay(100);
    histogram.disable();
    const { utilization } = performance.eventLoopUtilization(before);
    return {
      最长一次延迟: `${Math.round(histogram.max / 1e6)} 毫秒`,
      利用率: utilization.toFixed(2),
    };
  }
  return {
    等上游300毫秒: await measure(() => delay(300)),
    同步计算300毫秒: await measure(() => busy(300)),
  };
}
// #endregion q03

// #region q04
export async function q04() {
  const LOOP = 'let sum = 0; for (let i = 0; i < 3e8; i++) sum += i; ';
  async function heartbeatsDuring(work) {
    let beats = 0;
    const timer = setInterval(() => (beats += 1), 10);
    await work();
    clearInterval(timer);
    return beats;
  }
  const onMain = await heartbeatsDuring(() => new Function(LOOP)());
  const inWorker = await heartbeatsDuring(async () => {
    const worker = new Worker(LOOP, { eval: true });
    await once(worker, 'exit');
  });

  // 加密的异步版本用 libuv 线程池，默认 4 个线程：第 5 个要等前面的让出来
  const started = performance.now();
  const finished = await Promise.all(
    Array.from({ length: 5 }, async () => {
      await new Promise((resolve) => pbkdf2('口令', '盐', 200_000, 64, 'sha512', resolve));
      return performance.now() - started;
    }),
  );
  finished.sort((left, right) => left - right);
  return {
    主线程计算时的心跳: onMain,
    Worker计算时的心跳: inWorker > 5 ? '照常' : inWorker,
    第5个加密是第1个的几倍: (finished[4] / finished[0]).toFixed(1),
  };
}
// #endregion q04

// #region q05
export function q05() {
  // 都读 amount。后一种多一个名字各不相同的字段，于是有 32 种形状
  const same = (index) => ({ amount: index, city: '北京' });
  const many = (index) => ({ [`field${index % 32}`]: 0, amount: index, city: '北京' });
  function cost(make) {
    // 每次都用新的函数，免得被上一组数据影响
    const sum = new Function(
      'rows',
      'let total = 0; for (let i = 0; i < rows.length; i++) total += rows[i].amount; return total;',
    );
    const rows = Array.from({ length: 2000 }, (_, index) => make(index));
    for (let round = 0; round < 500; round += 1) sum(rows);
    const started = performance.now();
    for (let round = 0; round < 5000; round += 1) sum(rows);
    return ((performance.now() - started) * 1e6) / (5000 * rows.length);
  }
  const [mono, mega] = [cost(same), cost(many)];
  return {
    一种形状: `${mono.toFixed(1)} 纳秒一次`,
    三十二种形状: `${mega.toFixed(1)} 纳秒一次`,
    倍数: Math.round(mega / mono),
  };
}
// #endregion q05

// #region q06
export async function q06() {
  const require = createRequire(import.meta.url);
  const esm = await import('./modules/counter.mjs');
  esm.add();
  const cjs = require('./modules/counter.cjs');
  cjs.add();

  const cycleEsm = await import('./modules/cycle-a.mjs');
  const cycleCjs = require('./modules/cycle-a.cjs');
  let topLevelAwait;
  try {
    topLevelAwait = require('./modules/top-level-await.mjs').ready;
  } catch (error) {
    topLevelAwait = error.code;
  }
  return {
    加一之后: { ESM: esm.count, CJS: cjs.count },
    循环依赖: { ESM: cycleEsm.seen, CJS: { ...cycleCjs.seen, late: String(cycleCjs.seen.late) } },
    require加载ESM: {
      普通模块: require('./modules/counter.mjs').count,
      有顶层await: topLevelAwait,
    },
  };
}
// #endregion q06

// #region q07
export async function q07() {
  const leave = (mode) => {
    const child = spawnSync(process.execPath, [join(modules, 'leave.mjs'), mode], {
      encoding: 'utf8',
    });
    return `退出码 ${child.status}，${child.stdout.trim().replaceAll('\n', '，') || '没有日志'}`;
  };

  // 优雅关闭：先停止接新连接，等手上的请求做完，再关依赖
  const trace = [];
  const server = createServer(async (_request, response) => {
    trace.push('收到请求');
    await delay(50);
    response.end('ok');
    trace.push('答完请求');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const pending = fetch(`http://127.0.0.1:${server.address().port}`, {
    headers: { connection: 'close' },
  });
  await once(server, 'request');
  const closed = once(server, 'close');
  trace.push('不再接新连接');
  server.close();
  await closed;
  trace.push('关闭数据库连接');
  await pending;
  return {
    默认: leave('默认'),
    记下来继续: leave('记下来继续'),
    记下来退出: leave('记下来退出'),
    优雅关闭: trace,
  };
}
// #endregion q07
