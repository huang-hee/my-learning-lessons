/** 核对课文和脚本：搭档卡片、技术题和对照答案，要和计时脚本里念的一字不差。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { questions as bank } from '../../7-5-python-rag-deploy-deep-dive/examples/questions.ts';
import { reactQuestions } from '../examples/react-questions.ts';
import { interviews, roles, schedule, sets } from '../examples/scenarios.ts';

const page = readFileSync(
  new URL('../../../../site/docs/stage-7/7-6-mock-interviews/index.mdx', import.meta.url),
  'utf8',
);
const has = (text: string): void => {
  assert.ok(page.includes(text), `课文里没有「${text}」`);
};

for (const item of reactQuestions) {
  has(`#### 前端 ${item.id}. ${item.title}`);
  for (const text of [item.question, item.answer, item.followUp, item.followUpAnswer]) has(text);
  for (const lesson of item.revisit) has(`[${lesson}](/`);
}
for (const role of roles) {
  const { intro, deep, live, sets: variations } = interviews[role];
  for (const text of [intro, deep, live]) has(text);
  for (const set of sets) {
    const { design, changes, questions, extra, last } = variations[set];
    for (const text of [design, ...changes, extra, last]) has(text);
    has(`${set.toUpperCase()} 套是 ${questions.join('、')}`);
    const known = role === 'frontend' ? reactQuestions : bank;
    for (const id of questions)
      assert.ok(
        known.some((item) => item.id === id),
        `没有第 ${id} 题`,
      );
    const minutes = ([1, 2] as const).map((round) =>
      schedule(role, round, set).reduce((sum, stage) => sum + stage.minutes, 0),
    );
    assert.deepEqual(minutes, [50, 45], '两轮的总时长要和课文一致');
  }
}
console.log(`题面和课文一致：${roles.length} 个岗位，各 ${sets.length} 套`);
