import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: { practice: { type: 'boolean' }, 'seconds-per-minute': { type: 'string' } },
});
const practice = values.practice ?? false;
const scale = Number(values['seconds-per-minute'] ?? 60);
if (!Number.isInteger(scale) || scale < 1 || scale > 60) {
  throw new Error('--seconds-per-minute 应为 1 到 60 的整数');
}

const stages = [
  [4, '澄清需求', '试点有两位审核员。要确认编辑冲突、续传和最终答复的边界。'],
  [9, '工作台与数据流', '画出对话、编辑器和证据面板，指出它们各自订阅谁。'],
  [
    8,
    '续传与草稿恢复',
    [
      '流已连续应用到 16。先收到 18 的终态，再收到重复的 16。怎样补齐并确认完成？',
      '两人从草稿第 8 版开始编辑。你改了摘要，同事改了引用并先保存为第 9 版。你的保存遇到版本冲突，怎样恢复？',
    ].join('\n'),
  ],
  [
    7,
    '性能与验证',
    '追问：每秒到达 80 片，已有 500 条历史，审核员正在输入并向上翻阅。怎么减负，怎么量？',
  ],
  [
    7,
    '变化与复盘',
    '追问：服务端不再保留旧流事件，知识库同时更新到新版。你会保留、丢弃和重查哪些信息？',
  ],
] as const;

const input = createInterface({ input: stdin, output: stdout });
const session = new AbortController();
input.once('SIGINT', () => input.close());
input.once('close', () => session.abort());

async function runStage(minutes: number, title: string, prompt: string): Promise<void> {
  const budget = minutes * scale * 1000;
  const deadline = performance.now() + budget;
  const phase = new AbortController();
  const signal = AbortSignal.any([session.signal, phase.signal]);
  const advance = practice ? null : setTimeout(() => phase.abort(), budget);
  const tick = practice
    ? null
    : setInterval(() => {
        const left = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
        if (left > 0) console.log(`剩余 ${left} 秒`);
      }, scale * 1000);

  try {
    console.log(`\n${title} · ${minutes} 分钟\n${prompt}`);
    await input.question('写在 interview-notes.md，按回车推进。\n', { signal });
  } catch (error) {
    if (!signal.aborted) throw error;
    if (!session.signal.aborted) console.log('本段时间到。');
  } finally {
    if (advance !== null) clearTimeout(advance);
    if (tick !== null) clearInterval(tick);
  }
}

try {
  console.log(practice ? '手动推进｜设计练习' : `限时演练｜${35 * scale} 秒`);
  console.log('目标：在差旅核对工作台读流、查看制度版本、编辑并保存待审核答复。');
  await input.question('准备好后按回车开始，Ctrl+C 可退出。\n', { signal: session.signal });
  for (const [minutes, title, prompt] of stages) {
    if (session.signal.aborted) break;
    await runStage(minutes, title, prompt);
  }
  if (!session.signal.aborted) console.log('\n演练结束。保存答稿，再按课文的量表复盘。');
} catch (error) {
  if (!session.signal.aborted) throw error;
} finally {
  input.close();
}
