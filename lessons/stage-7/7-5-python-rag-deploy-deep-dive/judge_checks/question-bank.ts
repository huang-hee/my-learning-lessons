/** 核对题库和课文：四十道题的每一段文字都要逐字出现在课文里，课文里也不能多出题目。 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { questions } from '../examples/questions.ts';

const page = readFileSync(
  new URL(
    '../../../../site/docs/stage-7/7-5-python-rag-deploy-deep-dive/index.mdx',
    import.meta.url,
  ),
  'utf8',
);
const sections = page.split(/^(?=#{2,4} )/m).filter((text) => /^#### \d+\. /.test(text));

const headings = sections.map((text) => text.split('\n')[0]).sort();
const expected = questions.map((item) => `#### ${item.id}. ${item.title}`).sort();
assert.deepEqual(headings, expected, '课文和题库的题号、标题要一致');

for (const item of questions) {
  const section = sections.find((text) => text.startsWith(`#### ${item.id}. `)) ?? '';
  const { scenario, evidence, answer, pitfall, retry, followUp, followUpAnswer, revisit } = item;
  for (const text of [scenario, evidence, answer, pitfall, retry, followUp, followUpAnswer]) {
    assert.ok(section.includes(text), `第 ${item.id} 题：课文里没有「${text}」`);
  }
  for (const lesson of revisit) {
    const link = `(/stage-${lesson.split('.')[0]}/${lesson.replace('.', '-')}-`;
    assert.ok(section.includes(link), `第 ${item.id} 题：课文里没有链接到 ${lesson}`);
  }
  if (item.run) {
    assert.ok(section.includes(item.run), `第 ${item.id} 题：课文里没有写 ${item.run}`);
    assert.ok(existsSync(new URL(`../examples/${item.run}`, import.meta.url)), item.run);
  }
}
console.log(`题库和课文一致：${questions.length} 题`);
