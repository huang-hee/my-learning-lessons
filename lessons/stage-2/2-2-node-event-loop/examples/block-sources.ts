// 常见的阻塞来源各要占住主线程多久。每一项都是一次同步调用，期间别的请求一个也处理不了。
// 在课程目录 lessons/stage-2/2-2-node-event-loop 下运行：node examples/block-sources.ts

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function measure(label: string, work: () => unknown): void {
  const start = performance.now();
  work();
  console.log(`${label.padEnd(36)} ${(performance.now() - start).toFixed(0).padStart(5)} 毫秒`);
}

// region sources
const messages = Array.from({ length: 300_000 }, (_, i) => ({
  id: `msg-${i}`,
  role: 'assistant',
  content: '这是一条比较长的回复内容'.repeat(4),
}));
let json = '';
measure('JSON.stringify 30 万条消息', () => (json = JSON.stringify(messages)));
measure(`JSON.parse 同一份（${(json.length / 1e6).toFixed(0)} MB 字符）`, () => JSON.parse(json));

const file = join(tmpdir(), `block-sources-${process.pid}.json`);
writeFileSync(file, json);
measure('readFileSync 读同一份文件', () => readFileSync(file, 'utf8'));
rmSync(file);

const numbers = Array.from({ length: 1_000_000 }, () => Math.random());
measure('sort 100 万个数字', () => numbers.sort((a, b) => a - b));

// 嵌套的量词遇到「差一点匹配上」的输入，会尝试指数级的组合（回溯）
const evil = /^(a+)+$/;
evil.test('aaaa!'); // V8 第一次执行正则用解释器，慢得多；先用短输入跑一次，之后才是编译好的速度
for (const n of [22, 23, 24, 25, 26]) {
  measure(`正则 /^(a+)+$/ 匹配 ${n} 个 a 加一个 !`, () => evil.test(`${'a'.repeat(n)}!`));
}
// endregion sources
