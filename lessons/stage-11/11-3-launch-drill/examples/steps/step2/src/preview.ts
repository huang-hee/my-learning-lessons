// 每写完一步看一眼：node src/preview.ts。五秒的请求是编好的，不启动服务
import { decide, judge } from './decide.ts';
import { append, audit, startRecord } from './record.ts';
import type { DrillEvent, DrillRecord, Policy, Sample, Verdict } from './types.ts';
import { summarize } from './window.ts';

const policy: Policy = {
  windowMs: 1000,
  minRequests: 5,
  maxErrorRate: 0.05,
  maxTtftP95Ms: 500,
  breachWindows: 2,
  okWindows: 2,
};

// region samples
/** 第 second 秒里结束的 total 个请求，后面 cut 个说到一半断了，状态码都是 200 */
const inSecond = (second: number, total: number, cut: number): Sample[] =>
  Array.from({ length: total }, (_, index) => ({
    at: second * 1000 + index * 10,
    version: 'v2',
    status: 200,
    ttftMs: 20 + index,
    completed: index < total - cut,
  }));
const samples = [
  ...inSecond(0, 20, 0),
  ...inSecond(1, 3, 1),
  ...inSecond(2, 20, 0),
  ...inSecond(3, 20, 12),
  ...inSecond(4, 20, 20),
];
// endregion samples

console.log('第 1、2 步：每秒一个窗口');
const verdicts: Verdict[] = [];
for (let second = 0; second < 5; second += 1) {
  const stats = summarize(samples, {
    version: 'v2',
    from: second * 1000,
    to: second * 1000 + 1000,
  });
  verdicts.push(judge(stats, policy));
  const rate = stats.errorRate === null ? '—' : `${(stats.errorRate * 100).toFixed(0)}%`;
  const numbers = `${stats.requests} 个请求，失败率 ${rate}，首字 P95 ${stats.ttftP95Ms ?? '—'}`;
  console.log(
    `  第 ${second + 1} 秒：${numbers} → ${verdicts.at(-1)}，${decide(verdicts, policy)}`,
  );
}

console.log('第 3 步：切回之后马上写恢复');
const events: DrillEvent[] = [
  { kind: 'publish', at: 0, version: 'v2', percent: 10 },
  { kind: 'rollback', at: 5000, from: 'v2', to: 'v1', reason: '有人说不对劲' },
  { kind: 'recover', at: 5000 },
];
let record: DrillRecord = startRecord({
  id: 'preview',
  owner: '你的名字',
  stable: 'v1',
  candidate: 'v2',
  policy,
});
for (const event of events) {
  try {
    record = append(record, event);
    console.log(`  记下 ${event.kind}，现在是 ${record.phase}`);
  } catch (error) {
    console.log(`  拒绝 ${event.kind}：${(error as Error).message}`);
  }
}
for (const problem of audit(record)) console.log(`  审计：${problem}`);
