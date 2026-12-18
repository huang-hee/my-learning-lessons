import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
import { stdin } from 'node:process';
import { interviews } from './scenarios.ts';

const [role, variant = 'a', ...extra] = process.argv.slice(2);
if (
  (role !== 'frontend' && role !== 'fde') ||
  (variant !== 'a' && variant !== 'b') ||
  extra.length
) {
  console.error('用法：npm run rehearse -- <frontend|fde> [a|b]');
  process.exitCode = 1;
} else {
  const interview = interviews[role];
  const rounds = [...interview.opening, ...interview.followups[variant], ...interview.closing];
  const timings: string[] = [];
  const lines = createInterface({ input: stdin, terminal: false });
  let startedAt = performance.now();

  const show = (index: number) => {
    const [title, minutes, question] = rounds[index]!;
    console.log(`\n${index + 1}/${rounds.length} ${title} · ${minutes} 分钟\n${question}`);
    console.log('口述完毕按回车。输入 q 退出。');
  };

  console.log(`${interview.title} · ${variant.toUpperCase()} 套\n可录音或做笔记，终端只记录用时。`);
  show(0);
  for await (const line of lines) {
    if (line.trim() === 'q') break;
    if (line.trim()) continue;
    const [title, minutes] = rounds[timings.length]!;
    const seconds = Math.floor((performance.now() - startedAt) / 1000);
    timings.push(`${title}｜${seconds} 秒 / ${minutes * 60} 秒`);
    if (timings.length === rounds.length) break;
    show(timings.length);
    startedAt = performance.now();
  }

  stdin.pause();
  const summary = timings.length === rounds.length ? '演练完成' : '演练中止';
  console.log(`\n${summary}（${timings.length}/${rounds.length} 轮）`);
  for (const timing of timings) console.log(timing);
}
