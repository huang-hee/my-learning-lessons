import { performance } from 'node:perf_hooks';
import { setTimeout as wait } from 'node:timers/promises';

const phases = [
  { minute: 0, text: '澄清：谁使用、要作出什么决策、怎样算按时交付？' },
  { minute: 5, text: '画图：从员工请求到人工审核，标出身份与证据的边界。' },
  { minute: 18, text: '量化：对照单流程、串行与并行，算每条请求的耗时和成本，再求整批 p95。' },
  { minute: 28, text: '追问：制度换版、例外分支变慢、授权被撤回。挑一题说出行为和验证法。' },
  { minute: 33, text: '收束：给出上线选择、替代方案成立的条件和回退信号。' },
  { minute: 35, text: '到时。停笔，保留答稿，打开自评表。' },
] as const;

const rehearsal = process.argv.includes('--rehearse');
const msPerMinute = rehearsal ? 1000 : 60_000;
const started = performance.now();
console.log(
  rehearsal ? '快速试钟：每 1 秒模拟 1 分钟。' : '面试计时：35 分钟。Ctrl+C 可提前结束。',
);
for (const { minute, text } of phases) {
  const remaining = started + minute * msPerMinute - performance.now();
  if (remaining > 0) await wait(Math.ceil(remaining));
  console.log(`[${String(minute).padStart(2, '0')}:00] ${text}`);
}
