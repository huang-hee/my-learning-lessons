import { changedFields, checkParameters, sample } from '../solution/src/approval/parameters.ts';

const saved = sample(600);
const drafts = [
  ['按制度填写', sample(650)],
  ['两处都不对', sample(980).replace('"nights": 2', '"nights": 0')],
  ['删掉结尾大括号', sample(650).slice(0, -1)],
];
for (const [name, text] of drafts) {
  const problems = checkParameters(text);
  console.log(`${name} → ${problems.length ? '不能保存' : '允许保存'}`);
  for (const { pointer = '全文', message } of problems) console.log(`  ${pointer}：${message}`);
}

const compact = JSON.stringify(JSON.parse(saved));
console.log(
  `\n只改缩进：文本${compact === saved ? '相同' : '不同'}，字段改动`,
  changedFields(saved, compact),
);
