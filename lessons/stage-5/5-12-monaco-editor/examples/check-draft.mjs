import { sample, validateDraft } from '../solution/src/parameters.ts';

for (const [label, text] of [
  ['按制度填写', sample(650)],
  ['金额高于上限', sample(980)],
  ['删掉结尾大括号', sample(650).slice(0, -1)],
]) {
  console.log(`${label} → ${validateDraft(text) ?? '允许保存'}`);
}
