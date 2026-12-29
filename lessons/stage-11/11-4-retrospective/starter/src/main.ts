import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { findRoot, openCatalog } from './catalog.ts';
import { buildTable } from './gaps.ts';
import { myPlan } from './my-plan.ts';
import { checkPlan } from './plan.ts';
import { renderPlan, renderProblems, renderTable } from './report.ts';
import { ROLES } from './roles.ts';

const { values } = parseArgs({ options: { out: { type: 'string' } } });

const catalog = openCatalog(findRoot(import.meta.dirname));
const problems = checkPlan(myPlan, catalog);
console.log(renderProblems(problems));

/** 自查表要读 products 和 nextSteps，里面有写坏的就先不列 */
const unreadable =
  !Array.isArray(myPlan.nextSteps) ||
  problems.some(({ path }) => /^(products|nextSteps\[)/.test(path));

let written = false;
const role = ROLES.find(({ id }) => id === myPlan.role);
if (role === undefined) {
  console.log(`\nrole 要写成 ${ROLES.map(({ id }) => id).join(' 或 ')}，现在是「${myPlan.role}」`);
} else if (unreadable) {
  console.log('\n先改好 products 和 nextSteps 里的问题，再来看自查表');
} else {
  const rows = buildTable(role, myPlan.products, myPlan.nextSteps, catalog);
  console.log(`\n${renderTable(role, rows)}`);
  if (values.out !== undefined && problems.length === 0) {
    writeFileSync(values.out, renderPlan(myPlan, role, rows));
    written = true;
    console.log(`\n已写入 ${values.out}`);
  }
}
if (values.out !== undefined && !written) {
  console.log(`\n还有问题，没有写入 ${values.out}`);
}
