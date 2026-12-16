// 2.2 示例：用你的 server.ts 和 createLoopMonitor 看一次阻塞怎样拖慢别的请求，以及监控怎样发现它。
// pnpm lesson demo 2.2 运行参考答案；加 --mine 运行 workspace 里自己的代码。
// 左边的时间从每一幕开始算；「服务端」开头的行是服务进程里 onBlocked 打出的警告。

import { spawn } from 'node:child_process';
import { get } from 'node:http';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));

let sceneStart = performance.now();
const log = (text: string) =>
  console.log(`[${((performance.now() - sceneStart) / 1000).toFixed(2).padStart(5)}s] ${text}`);

const child = spawn(process.execPath, [fileURLToPath(new URL('serve.ts', import.meta.url))], {
  env: { ...process.env, LESSON_TARGET: target },
  stdio: ['pipe', 'pipe', 'inherit'],
});
const port = await new Promise<number>((resolve, reject) => {
  createInterface({ input: child.stdout }).on('line', (line) => {
    const match = /^port (\d+)$/.exec(line);
    if (match) resolve(Number(match[1]));
    else if (line.startsWith('warn ')) log(`服务端 ⚠ ${line.slice(5)}`);
  });
  child.on('exit', () => reject(new Error('server.ts 没能启动，错误见上面的输出')));
});

function request(path: string): Promise<{ ms: number; body: string }> {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path, agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ ms: performance.now() - start, body }));
    }).on('error', reject);
  });
}

/** 把 /metrics 的 JSON 写成一行人能读的文字；不是快照时原样返回 */
async function metrics(): Promise<string> {
  const { body } = await request('/metrics');
  try {
    const s = JSON.parse(body) as Record<string, number>;
    if (typeof s['meanMs'] !== 'number') return body;
    const ms = (key: string) => (s[key] ?? NaN).toFixed(1);
    return `平均 ${ms('meanMs')}、P99 ${ms('p99Ms')}、最大 ${ms('maxMs')} 毫秒，利用率 ${((s['utilization'] ?? NaN) * 100).toFixed(0)}%`;
  } catch {
    return body;
  }
}

/** 每 50 毫秒查一次健康检查，持续 durationMs，打印每次的耗时 */
async function probe(durationMs: number): Promise<void> {
  const checks: Promise<void>[] = [];
  for (let at = 0; at < durationMs; at += 50) {
    checks.push(
      request('/healthz').then(({ ms }) => log(`/healthz ${ms.toFixed(0).padStart(4)} 毫秒`)),
    );
    await sleep(50);
  }
  await Promise.all(checks);
}

console.log('第一幕：服务空闲，每 50 毫秒查一次健康检查，然后读 /metrics');
await request('/metrics'); // 从这里开始计数
sceneStart = performance.now();
await probe(300);
log(`/metrics → ${await metrics()}`);
// snapshot() 里的 reset() 之后，直方图要到下一次采样才重新开始计时，
// 紧接着开始的阻塞记不进去；等过几个采样间隔再开始第二幕
await sleep(50);

console.log('\n第二幕：有人导出了一份 60 万条消息的 JSON，同时健康检查照常在查');
console.log('  导出在主线程上同步序列化，期间健康检查只能排队；监控在阻塞结束后上报一次');
sceneStart = performance.now();
const exporting = request('/api/export?rows=600000').then(({ ms }) =>
  log(`/api/export 完成，${ms.toFixed(0)} 毫秒`),
);
await probe(600);
await exporting;

console.log('\n第三幕：连读两次 /metrics，第一次看到刚才的阻塞，第二次已经重新计数');
sceneStart = performance.now();
log(`/metrics → ${await metrics()}`);
await sleep(300);
log(`/metrics → ${await metrics()}`);

child.stdin.end();
