// pnpm lesson demo 2.4：用导出函数跑四个场景。--mine 时跑自己的代码。
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { logSource, makePeriod, periodsFor } from './data.ts';
import {
  collectingSink,
  describeError,
  exportFile,
  loadExport,
  outputLines,
  within,
} from '../tests/support.ts';

const { exportMessages } = await loadExport();
const MB = 1024 * 1024;
const mb = (bytes: number) => `${(bytes / MB).toFixed(1)} MB`;

console.log('① 导出一小段日志：只要会话 s-1，手机号打码');
const sample = [
  {
    id: 'm1',
    sessionId: 's-1',
    role: 'user',
    content: '我的手机号是 13812345678',
    createdAt: '2026-01-01T00:00:01.000Z',
  },
  {
    id: 'm2',
    sessionId: 's-2',
    role: 'assistant',
    content: '别的会话',
    createdAt: '2026-01-01T00:00:02.000Z',
  },
];
const text = `${sample.map((message) => JSON.stringify(message)).join('\n')}\n{坏行\n`;
const sink = collectingSink();
try {
  const stats = await exportMessages(
    Readable.from([Buffer.from(text)], { objectMode: false }),
    sink,
    {
      filter: (message) => message.sessionId === 's-1',
      redact: (message) => ({
        ...message,
        content: message.content.replace(/\d{11}/g, '***********'),
      }),
    },
  );
  console.log(`   统计：${JSON.stringify(stats)}`);
  for (const line of outputLines(sink)) console.log(`   解压后：${line}`);
} catch (error) {
  // 数据里最后一行是坏行：没处理坏行时整个导出失败，打印原因后接着看后面几幕
  console.log(`   导出失败：${describeError(error)}`);
}

console.log('② 在只有 64 MB 堆的子进程里导出 300 MB（边生成边读，不落盘），各项内存的峰值');
const child = spawnSync(
  process.execPath,
  ['--max-old-space-size=64', join(import.meta.dirname, 'big-export.ts'), exportFile, '300'],
  { encoding: 'utf8' },
);
try {
  const result = JSON.parse(child.stdout.trim().split('\n').at(-1) ?? '') as {
    seconds: number;
    stats: { exported: number };
    peak: { rss: number; heapUsed: number; arrayBuffers: number };
  };
  const { peak } = result;
  console.log(`   用时 ${result.seconds.toFixed(1)} 秒，导出 ${result.stats.exported} 条`);
  console.log(
    `   rss ${mb(peak.rss)}，heapUsed ${mb(peak.heapUsed)}，arrayBuffers ${mb(peak.arrayBuffers)}（数字取决于机器）`,
  );
} catch {
  const last = (child.stderr || child.stdout).trim().split('\n').slice(-3).join(' / ');
  console.log(`   子进程没有导出完（退出码 ${child.status}）：${last}`);
}

console.log('③ 目标卡住不动 1 秒，源被读了多少');
{
  const period = makePeriod();
  let read = 0;
  const source = logSource(period, periodsFor(48, period), { onRead: (bytes) => (read = bytes) });
  const stuck = collectingSink({ stuck: true });
  const controller = new AbortController();
  exportMessages(source, stuck, { signal: controller.signal }).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 1000));
  console.log(`   源一共 48 MB，被读了 ${mb(read)}；目标缓冲区里排着 ${mb(stuck.writableLength)}`);
  controller.abort();
  source.destroy();
  stuck.destroy();
}

console.log('④ 出错和取消时，三个流的状态');
async function scenario(
  label: string,
  run: (source: Readable, sink: ReturnType<typeof collectingSink>) => Promise<unknown>,
  source: Readable,
  target: ReturnType<typeof collectingSink>,
) {
  const outcome = await within(
    run(source, target).then(
      () => '正常完成',
      (error: unknown) => `拒绝：${describeError(error)}`,
    ),
    3000,
  );
  const upstream = target.upstream;
  const state = (destroyed: boolean | undefined) => (destroyed === true ? '已关闭' : '没关闭');
  console.log(`   ${label}：${outcome === 'timeout' ? '3 秒内没有结束' : outcome}`);
  console.log(
    `     源${state(source.destroyed)}，${upstream === undefined ? '' : `压缩流${state(upstream.destroyed)}，`}目标${state(target.destroyed)}`,
  );
  source.destroy();
  target.destroy();
}
const period = makePeriod();
await scenario(
  '源出错',
  (source, target) => exportMessages(source, target),
  Readable.from(
    (async function* () {
      yield period.buffer;
      await new Promise((resolve) => setImmediate(resolve)); // 读到一半，等一轮磁盘
      throw new Error('读日志时磁盘出错');
    })(),
    { objectMode: false },
  ),
  collectingSink(),
);
await scenario(
  '目标出错',
  (source, target) => exportMessages(source, target),
  logSource(period, periodsFor(16, period)),
  collectingSink({ failOnWrite: 1, error: new Error('目标磁盘满了') }),
);
const controller = new AbortController();
setTimeout(() => controller.abort(new Error('用户点了取消')), 50);
await scenario(
  '50 毫秒后取消',
  (source, target) => exportMessages(source, target, { signal: controller.signal }),
  logSource(period, periodsFor(48, period)),
  collectingSink({ stuck: true }),
);
