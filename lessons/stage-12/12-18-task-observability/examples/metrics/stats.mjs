// 从 Go 执行器的日志算出队列的几个指标。不传文件时用旁边的 sample.jsonl。
import { readFileSync } from 'node:fs';

const file = process.argv[2] ?? new URL('sample.jsonl', import.meta.url);
const events = readFileSync(file, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line))
  .filter((event) => event.jobId && event.status)
  .map((event) => ({ ...event, at: Date.parse(event.time) }));

// #region 指标
const waits = []; // 每一轮从入队到第一次开始执行等了多久
const waitingSince = new Map(); // executionId → 从什么时候开始排队
let longest = 0;
let attempts = 0;
let retries = 0;
const finished = {};

for (const { executionId, status, attempt, at } of events) {
  if (status === 'queued') {
    waitingSince.set(executionId, at);
    longest = Math.max(longest, waitingSince.size);
  } else if (status === 'running') {
    attempts += 1;
    // 停机归还的任务会再排一次队，所以只在第 1 次尝试时算等待
    if (attempt > 1) retries += 1;
    else if (waitingSince.has(executionId)) waits.push(at - waitingSince.get(executionId));
    waitingSince.delete(executionId);
  } else if (['succeeded', 'dead_letter', 'cancelled'].includes(status)) {
    finished[status] = (finished[status] ?? 0) + 1;
    waitingSince.delete(executionId);
  }
}
// #endregion 指标

waits.sort((a, b) => a - b);
// 第 95 百分位：把等待时长从短到长排好，95% 的任务不超过它
const p95 = waits[Math.ceil(waits.length * 0.95) - 1] ?? 0;
const seconds = (ms) => `${(ms / 1000).toFixed(1)} 秒`;

console.log(`队列：最多同时排 ${longest} 项，现在还有 ${waitingSince.size} 项`);
console.log(
  `首次等待：中位 ${seconds(waits[Math.floor((waits.length - 1) / 2)] ?? 0)}，P95 ${seconds(p95)}`,
);
console.log(
  `尝试：共 ${attempts} 次，其中重试 ${retries} 次，占 ${Math.round((retries / (attempts || 1)) * 100)}%`,
);
console.log(
  `结束：${Object.entries(finished)
    .map(([name, count]) => `${name} ${count}`)
    .join('，')}`,
);
