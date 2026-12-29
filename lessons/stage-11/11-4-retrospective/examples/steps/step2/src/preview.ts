import { findRoot, openCatalog } from './catalog.ts';
import { checkRef } from './evidence.ts';
import { buildTable } from './gaps.ts';
import { checkPlan } from './plan.ts';
import { renderProblems, renderTable } from './report.ts';
import { ROLES } from './roles.ts';
import { vague } from './vague.ts';

const catalog = openCatalog(findRoot(import.meta.dirname));

console.log('第 1 步：核对五条依据');
for (const ref of [
  '2.19',
  '2.99',
  'projects/realtime-gateway/spec/README.md',
  '/Users/me/review.md',
  '同事都说好用',
]) {
  console.log(`  ${ref}：${checkRef(ref, catalog) ?? '对得上'}`);
}

console.log('\n第 2 步：检查 vague.ts 里那份计划');
console.log(renderProblems(checkPlan(vague, catalog)));

console.log('\n第 3 步：只做过流式界面的人，离岗位还差什么');
const [role] = ROLES;
if (role !== undefined) {
  const products = [
    {
      name: '流式对话客户端',
      ref: 'lessons/stage-1/1-14-streaming-chat-client/solution/src/App.tsx',
      shows: ['stream'],
    },
    { name: '上线演练', ref: '11.3', shows: ['release'] },
  ];
  console.log(renderTable(role, buildTable(role, products, [], catalog)));
}
