// 核对几份各放一处的内容没有走样：起始代码和参考答案的材料、案例 A 的代码、样例乙和案例 A 的计划
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { kindText, plan } from '../solution/src/case-a/plan.ts';
import { renderPlan } from '../solution/src/render.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

for (const path of [
  'materials/范围说明.md',
  'src/forms.ts',
  'src/case.ts',
  'src/render.ts',
  'src/demo.ts',
  'src/export.ts',
  'src/case-a/plan.ts',
  'src/case-a/samples.ts',
]) {
  assert.equal(read(`../solution/${path}`), read(`../starter/${path}`), path);
}

const body = (text: string) => text.slice(text.indexOf('## ')).trim();
assert.equal(
  body(read('../review/验证计划-乙.md')),
  body(renderPlan('差旅报销草稿', plan, kindText)),
);

console.log('材料和样例都对得上');
