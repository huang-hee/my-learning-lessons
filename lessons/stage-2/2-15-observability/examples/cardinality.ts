// 标签基数：标签每多一种取值就多一条序列，直方图的一条序列又是十几行。
// 在课程目录 lessons/stage-2/2-15-observability 下运行：node examples/cardinality.ts

import { createRegistry } from '../solution/src/metrics.ts';

const buckets = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

// region url-label
function simulate(label: (sessionId: string) => string): { lines: number; bytes: number } {
  const registry = createRegistry();
  const durations = registry.histogram('http_request_duration_seconds', '请求耗时', buckets);
  for (let i = 0; i < 1000; i += 1) {
    const sessionId = `ses_${i.toString().padStart(4, '0')}`;
    durations.observe(0.3, { method: 'POST', route: label(sessionId) });
  }
  const text = registry.render();
  return {
    lines: text.split('\n').filter((line) => line !== '' && !line.startsWith('#')).length,
    bytes: Buffer.byteLength(text),
  };
}

const byUrl = simulate((id) => `/api/sessions/${id}/reply`); // request.url
const byRoute = simulate(() => '/api/sessions/:id/reply'); // request.routeOptions.url
// endregion url-label

console.log('1000 个会话各发一次请求之后，/metrics 里这一个直方图有多少行');
console.log(
  `  标签用 request.url：           ${byUrl.lines} 行，${(byUrl.bytes / 1024).toFixed(0)} KB`,
);
console.log(`  标签用 request.routeOptions.url：${byRoute.lines} 行，${byRoute.bytes} 字节`);
