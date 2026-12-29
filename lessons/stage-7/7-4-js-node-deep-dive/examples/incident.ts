// 用法：node examples/incident.ts <服务目录>
// 把线上报来的八个现象各重现一次，打印看到的数字和日志
import { fork } from 'node:child_process';
import { getEventListeners, once } from 'node:events';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { eventually, fetchText, open, startService } from '../dev/harness.ts';

const lesson = join(import.meta.dirname, '..');
const target = resolve(process.argv[2] ?? join(lesson, 'starter'));
const show = (title: string, ...lines: string[]) =>
  console.log(`\n${title}\n${lines.map((line) => `  ${line}`).join('\n')}`);

const text = '出差申请先交部门负责人审批，发票在返程后十个工作日内提交。'.repeat(150);
const searching = await startService(target, {
  documents: Array.from({ length: 4000 }, (_, index) => ({ id: `doc-${index}`, text })),
});
await fetchText(`${searching.base}/health`);
const search = fetchText(`${searching.base}/search?q=${text.slice(0, 27)}`);
const asked = performance.now();
await fetchText(`${searching.base}/health`);
const healthTook = performance.now() - asked;
await search;
const searchTook = performance.now() - asked;
await searching.close();
show(
  '一、有人搜索时，健康检查也变慢了',
  `搜索用了 ${Math.round(searchTook)} 毫秒，同时发的 /health 等了 ${Math.round(healthTook)} 毫秒`,
);

const child = fork(join(lesson, 'dev/audit-host.ts'), [target], {
  stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
});
const exited = once(child, 'exit').then(([code]) => `进程退出了，退出码 ${String(code)}`);
const [{ base }] = (await once(child, 'message')) as [{ base: string }];
const { body } = await fetchText(`${base}/ask?q=住宿上限`, 'r-1');
show(
  '二、审计库连不上的那天，服务反复重启',
  `回答：${body}`,
  await Promise.race([exited, delay(200, '200 毫秒后服务还在')]),
);
child.kill();

const gates = new Map<string, PromiseWithResolvers<string>>();
const mixing = await startService(target, {
  connect: () =>
    Promise.resolve({
      query: (question: string) => {
        const gate = Promise.withResolvers<string>();
        gates.set(question, gate);
        return gate.promise;
      },
      close: () => Promise.resolve(),
    }),
});
const both = [
  fetchText(`${mixing.base}/ask?q=住宿`, 'r-1'),
  fetchText(`${mixing.base}/ask?q=机票`, 'r-2'),
];
await eventually(() => gates.size === 2);
gates.get('住宿')?.resolve('650 元');
gates.get('机票')?.resolve('经济舱');
await Promise.all(both);
await mixing.close();
show(
  '三、按编号查日志，查到的是别人的问题（r-1 问住宿，r-2 问机票）',
  ...mixing.logs.map((entry) => JSON.stringify(entry)),
);

const shutdown = new AbortController();
let cancelled = '上游没有收到取消';
let asking = false;
const leaving = await startService(target, {
  shutdown: shutdown.signal,
  connect: () =>
    Promise.resolve({
      query: (question: string, signal: AbortSignal) => {
        if (question === '快') return Promise.resolve('好');
        asking = true;
        return new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            cancelled = '上游收到了取消';
            reject(signal.reason as Error);
          });
        });
      },
      close: () => Promise.resolve(),
    }),
});
const user = new AbortController();
const gone = fetch(`${leaving.base}/ask?q=慢`, { signal: user.signal }).catch(() => {});
await eventually(() => asking);
user.abort();
await gone;
await delay(200);
for (let index = 0; index < 50; index += 1) await fetchText(`${leaving.base}/ask?q=快`);
const listeners = getEventListeners(shutdown.signal, 'abort').length;
await leaving.close();
show(
  '四、用户关掉页面，上游账单照样在涨',
  `用户离开 200 毫秒后：${cancelled}`,
  `处理完 51 个请求，shutdown 上挂着 ${listeners} 个监听器`,
);

const failing = await startService(target, {
  connect: () =>
    Promise.resolve({
      query: () => Promise.reject(new Error('上游超时')),
      close: () => Promise.reject(new Error('连接已经断了')),
    }),
});
await fetchText(`${failing.base}/ask?q=住宿`, 'r-1');
await failing.close();
show(
  '五、日志说连接断了，网络组说网络没问题（实际是上游超时）',
  ...failing.logs.map((entry) => JSON.stringify(entry)),
);

let taken = 0;
const cursor = { open: true };
const exporting = await startService(target, {
  rows: async function* () {
    try {
      for (; taken < 20_000; taken += 1) {
        if (taken % 50 === 0) await new Promise((next) => setImmediate(next));
        yield '住'.repeat(2000);
      }
    } finally {
      cursor.open = false;
    }
  },
});
const before = process.memoryUsage().rss;
const reader = await open(`${exporting.base}/export`);
reader.on('error', () => {});
await delay(1000);
const grown = Math.round((process.memoryUsage().rss - before) / 1024 / 1024);
show(
  '六、有人在慢网络上下载，内存涨到报警',
  `对方一个字节没读，已经取了 ${taken} 行，内存多了 ${grown} MB`,
);
taken = 0;
cursor.open = true;
const interrupted = await open(`${exporting.base}/export`);
interrupted.on('error', () => {});
await once(interrupted, 'data');
interrupted.destroy();
reader.destroy();
await delay(300);
await exporting.close();
show(
  '七、下载中途取消几次，数据库连接就用完了',
  `断开 300 毫秒后，数据库游标${cursor.open ? '还开着' : '关了'}`,
);

let reads = 0;
const memory = fork(join(lesson, 'dev/memory-host.ts'), [target], { execArgv: ['--expose-gc'] });
const [{ kept }] = (await once(memory, 'message')) as [{ kept: number }];
const caching = await startService(target, {
  readDocument: async () => {
    reads += 1;
    await delay(5);
    return Buffer.from('住宿每晚最高 650 元');
  },
});
const url = `${caching.base}/snippet?doc=a&start=0&end=6`;
await Promise.all(Array.from({ length: 5 }, () => fetchText(url)));
await caching.close();
show(
  '八、堆没怎么涨，内存却一直在涨',
  `缓存了 10 段、每段 20 字节，10 篇 2 MB 的原文还留着 ${kept} 篇`,
  `5 个请求同时要同一段，原文读了 ${reads} 次`,
);
process.exit();
