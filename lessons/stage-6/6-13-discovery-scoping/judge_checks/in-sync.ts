// 核对几份各放一处的内容没有走样：起始代码和参考答案共用的材料与代码、判题写死的统计结果、样例乙和案例 A 的范围说明
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { scope } from '../examples/case-a/scope.ts';
import { measure } from '../solution/src/measure.ts';
import { renderScope } from '../solution/src/render.ts';
import { exportWindow } from '../solution/src/tickets.ts';
import { tickets, truth } from '../tests/materials.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const names = readdirSync(new URL('../starter/materials/', import.meta.url)).sort();
assert.deepEqual(readdirSync(new URL('../solution/materials/', import.meta.url)).sort(), names);
for (const name of names) {
  assert.equal(read(`../solution/materials/${name}`), read(`../starter/materials/${name}`), name);
}

for (const name of ['forms', 'case', 'tickets', 'render', 'export', 'demo']) {
  const path = `src/${name}.ts`;
  assert.equal(read(`../solution/${path}`), read(`../starter/${path}`), path);
}

assert.deepEqual(measure(tickets(), exportWindow), truth);

const body = (text: string) => text.slice(text.indexOf('## 目标')).trim();
assert.equal(body(read('../review/范围说明-乙.md')), body(renderScope(scope)));

console.log('材料和样例都对得上');
