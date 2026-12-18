import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { reviewKeys, topics } from './bank-types.ts';
import { reviewAnswer, selectQuestions, showPrompt } from './index.ts';
import { questions } from './questions.ts';

const rawTopic = process.argv[2];
const topic = topics.find((item) => item === rawTopic);
const fromId = process.argv[3] === undefined ? 1 : Number(process.argv[3]);
const queue =
  topic && Number.isInteger(fromId) && fromId >= 1 ? selectQuestions(questions, topic, fromId) : [];
const focus = {
  evidence: '指出了题里支持判断的那条证据',
  mechanism: '解释了证据和现象之间的因果',
  boundary: '交代了限制，并给出可以执行的验证',
};

if (!queue.length) {
  console.error('用法：node src/rehearse.ts <python|rag|deploy> [起始题号]。该范围应有题目。');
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
      const prompt = showPrompt(question);
      console.log(
        '\n第 %d 题 · %s\n情境：%s\n证据：%s',
        prompt.id,
        prompt.title,
        prompt.scenario,
        prompt.evidence,
      );
      const spoken = await ask('先口述 60～90 秒，再输入一句原话作记录（输入 q 结束）。');
      if (spoken === undefined || spoken.trim() === 'q') break;
      if (!spoken.trim()) {
        console.log('本题跳过。可用题号重新进入。');
        continue;
      }

      console.log('示范：%s\n误区：%s', question.answer, question.pitfall);
      const answers = await ask(
        reviewKeys.map((key, index) => `${index + 1}. ${focus[key]}`).join('\n') +
          '\n输入有做到的编号，例如 13（没有就直接回车）。',
      );
      if (answers === undefined) break;
      const review = reviewAnswer(question, {
        spoken,
        checked: {
          evidence: answers.includes('1'),
          mechanism: answers.includes('2'),
          boundary: answers.includes('3'),
        },
      });
      console.log('原话：%s', review.spoken);
      const hasGaps = review.missing.length > 0;
      if (hasGaps) {
        console.log('待补：%s', review.missing.map((key) => focus[key]).join('、'));
        console.log('重答动作：%s', review.recommendation);
        console.log('重进本题：node src/rehearse.ts %s %d', question.topic, question.id);
      } else {
        console.log('三项均已覆盖。');
      }
      const followUp = hasGaps ? question.followUp : review.recommendation;
      const next = await ask(`追问：${followUp}\n先答，再按回车对照（输入 q 结束）。`);
      if (next === undefined || next.trim() === 'q') break;
      console.log('追问对照：' + question.followUpAnswer);
    }
  } finally {
    reader.close();
  }
}
