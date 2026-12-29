// 平均值和 P95 各看得见什么。node examples/mean-vs-p95.ts
import { p95, type RequestRecord } from '../solution/src/index.ts';

function answered(times: number[]): RequestRecord[] {
  return times.map((durationMs, index) => ({
    requestId: `req-${index + 1}`,
    runId: `run-${index + 1}`,
    journey: 'knowledge-answer',
    attempt: 1,
    outcome: 'completed',
    durationMs,
    costMicros: 0,
  }));
}

function show(name: string, times: number[]): void {
  const mean = times.reduce((sum, time) => sum + time, 0) / times.length;
  console.log(`${name}：${times.length} 次，平均 ${mean} ms，P95 ${p95(answered(times))} ms`);
}

// region samples
const steady = Array<number>(20).fill(300);
const twoSlow = [...Array<number>(18).fill(200), 1200, 1200];
const oneSlow = [...Array<number>(19).fill(200), 2200];

show('每次都差不多', steady);
show('20 次里有 2 次慢', twoSlow);
show('20 次里有 1 次慢', oneSlow);
// endregion samples
