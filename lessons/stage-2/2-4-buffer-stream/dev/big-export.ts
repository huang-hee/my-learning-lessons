// 在子进程里导出约 N MB 的日志，数据边生成边读，不落盘。判题用 --max-old-space-size=64 启动它。
// 用法：node --max-old-space-size=64 big-export.ts <export.ts 的路径> <MB 数>
import { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { logSource, makePeriod, periodsFor } from './data.ts';

type ExportModule = typeof import('../solution/src/export.ts');

const [file, megabytes = '300'] = process.argv.slice(2);
const { exportMessages } = (await import(pathToFileURL(file!).href)) as ExportModule;

const period = makePeriod();
const periods = periodsFor(Number(megabytes), period);
const peak = { rss: 0, heapUsed: 0, arrayBuffers: 0 };
function sample(): void {
  const usage = process.memoryUsage();
  peak.rss = Math.max(peak.rss, usage.rss);
  peak.heapUsed = Math.max(peak.heapUsed, usage.heapUsed);
  peak.arrayBuffers = Math.max(peak.arrayBuffers, usage.arrayBuffers);
}
// 定时采样在同步跑得很久的代码里会被饿住，所以每读一片、每写一片也采一次
const timer = setInterval(sample, 20);

let written = 0;
const sink = new Writable({
  write(chunk: Buffer, _encoding, callback) {
    written += chunk.length;
    sample();
    callback();
  },
});
const started = performance.now();
const stats = await exportMessages(logSource(period, periods, { onRead: sample }), sink, {
  filter: (message) => message.sessionId === 's-1',
});
clearInterval(timer);
sample();
console.log(
  JSON.stringify({
    bytes: period.buffer.length * periods,
    seconds: (performance.now() - started) / 1000,
    written,
    stats: { ...stats, badLines: stats.badLines.length },
    expected: {
      lines: period.lines * periods,
      exported: period.inSession1 * periods,
      badLines: period.bad * periods,
    },
    peak,
  }),
);
