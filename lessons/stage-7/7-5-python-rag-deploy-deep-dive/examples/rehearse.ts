/** 终端练习：一次出一题，先口述，再看示范和追问。用法见下面的 USAGE。 */
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { type ReviewKey, reviewKeys, topics } from './bank-types.ts';
import { questions } from './questions.ts';

const COMMAND = 'node lessons/stage-7/7-5-python-rag-deploy-deep-dive/examples/rehearse.ts';
const USAGE = `用法：${COMMAND} <${topics.join('|')}> [起始题号]`;
const focus: Record<ReviewKey, string> = {
  evidence: '指出了题里支持判断的那条证据',
  mechanism: '解释了证据和现象之间的因果',
  boundary: '交代了限制，并给出可以执行的验证',
};

const topic = topics.find((item) => item === process.argv[2]);
const from = Number(process.argv[3] ?? 1);
const queue = questions.filter((item) => item.topic === topic && item.id >= from);

if (queue.length === 0) {
  console.error(`${USAGE}\n这个范围里没有题目。`);
  process.exitCode = 1;
} else {
  const reader = createInterface({ input: stdin, output: stdout });
  const lines = reader[Symbol.asyncIterator]();
  async function ask(label: string): Promise<string | undefined> {
    console.log(label);
    return (await lines.next()).value;
  }
  try {
    for (const question of queue) {
      console.log(`\n第 ${question.id} 题 · ${question.title}`);
      console.log(`情境：${question.scenario}\n证据：${question.evidence}`);
      const spoken = await ask('先口述 60～90 秒，再输入一句原话作记录（输入 q 结束）。');
      if (spoken === undefined || spoken.trim() === 'q') break;
      if (!spoken.trim()) {
        console.log('本题跳过。可用题号重新进入。');
        continue;
      }

      console.log(`示范：${question.answer}\n易错点：${question.pitfall}`);
      const choices = reviewKeys.map((key, index) => `${index + 1}. ${focus[key]}`).join('\n');
      const done = await ask(`${choices}\n输入有做到的编号，例如 13（没有就直接回车）。`);
      if (done === undefined) break;
      const missing = reviewKeys.filter((_, index) => !done.includes(String(index + 1)));
      console.log(`原话：${spoken}`);
      if (missing.length > 0) {
        console.log(`待补：${missing.map((key) => focus[key]).join('、')}`);
        console.log(`重答动作：${question.retry}\n回看：${question.revisit.join('、')}`);
        console.log(`重进本题：${COMMAND} ${question.topic} ${question.id}`);
      } else {
        console.log('三项均已覆盖。');
      }
      const next = await ask(`追问：${question.followUp}\n先答，再按回车对照（输入 q 结束）。`);
      if (next === undefined || next.trim() === 'q') break;
      console.log(`追问对照：${question.followUpAnswer}`);
    }
  } finally {
    reader.close();
  }
}
