import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';

/** 40 分钟限时演练。到点自动换段，也可以按回车提前进入下一段 */
const { values } = parseArgs({
  options: {
    question: { type: 'string', default: 'runs' },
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
  runs: {
    title: '多租户的 Agent 运行服务',
    brief: '200 家公司共用，每天 20 万次运行，一次约 20 秒，一成要等人确认，平均等 10 分钟。',
    hardest: '两家公司同时占满名额；进程重启时有几百个运行没做完；写操作没收到回应。',
    change: '最大的客户要求数据只留在他自己的机房。你的设计哪里要改？',
  },
  knowledge: {
    title: '企业知识库问答',
    brief: '3000 名员工，每人每天 10 个问题，2 万份文档，按部门授权。5 秒内要有结论。',
    hardest: '权限在回答途中变了；原文更正了索引没跟上；模型慢的时候怎么守住 5 秒。',
    change: '推广到整个集团，4 万人、30 万份文档。模型、人、机器各算一遍，先撞上哪个？',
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
  [10, '组件、数据流和接口', '画框和箭头，标出谁能做决定、数据存在哪，写三到四个接口。'],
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
