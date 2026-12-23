import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';

/** 40 分钟限时演练。到点自动换段，也可以按回车提前进入下一段 */
const { values } = parseArgs({
  options: {
    question: { type: 'string', default: 'workbench' },
    'seconds-per-minute': { type: 'string', default: '60' },
  },
});

interface Question {
  title: string;
  brief: string;
  hardest: string;
  change: string;
}

const questions: Record<string, Question> = {
  workbench: {
    title: '流式对话加工具确认的 Agent 工作台前端',
    brief: '审核员提问、看引用、确认 Agent 要做的写操作。每秒最多 80 片文字，旧会话 500 条。',
    hardest: '断线后不缺不重；两位审核员同时处理一条确认；一边输入一边收流不卡。',
    change: '服务端只保留最近 5 分钟的事件。你的恢复办法哪里要改？',
  },
  canvas: {
    title: '可编排工作流的画布编辑器',
    brief: '一张图最多 1000 个节点、3000 条连线。200 人同时编辑各自的图，断网也能改。',
    hardest: '两人先后保存；保存的响应丢了；运行状态映射回画布，而图已经改过。',
    change: '图大到 10000 个节点，产品要求两个人能同时编辑同一张图。',
  },
};

const question = questions[values.question];
const scale = Number(values['seconds-per-minute']);
if (question === undefined) {
  throw new Error(`--question 只能是 ${Object.keys(questions).join(' 或 ')}`);
}
if (!Number.isInteger(scale) || scale < 1 || scale > 60) {
  throw new Error('--seconds-per-minute 应为 1 到 60 的整数');
}

const stages: [minutes: number, title: string, prompt: string][] = [
  [5, '澄清', '问三个会改变设计的问题，写下你假设的答案。'],
  [5, '估算', '写输入、公式、结果，再写这个数逼出了什么决定。'],
  [10, '组件、数据流和接口', '画框和箭头，每份数据标出写入者，写三到四个接口。'],
  [12, '最难的两三处', question.hardest],
  [5, '条件变化', question.change],
  [3, '收尾', '怎么观测、坏了怎么降级、下一步先做哪件。一句话说清放弃了什么。'],
];

const input = createInterface({ input: stdin, output: stdout });
const session = new AbortController();
input.once('SIGINT', () => input.close());
input.once('close', () => session.abort());

console.log(`题目：${question.title}\n${question.brief}`);
let begin = 0;
for (const [minutes, title, prompt] of stages) {
  if (session.signal.aborted) break;
  console.log(`\n[第 ${begin}～${begin + minutes} 分钟] ${title}\n${prompt}`);
  begin += minutes;
  const phase = AbortSignal.timeout(minutes * scale * 1000);
  try {
    await input.question('写完按回车进入下一段。\n', {
      signal: AbortSignal.any([session.signal, phase]),
    });
  } catch (error) {
    if (!phase.aborted && !session.signal.aborted) throw error;
    if (!session.signal.aborted) console.log('时间到。');
  }
}
if (!session.signal.aborted) console.log('\n停笔。打开课文的自查表打分。');
input.close();
