import { findRoot, openCatalog } from '../solution/src/catalog.ts';
import { checkPlan } from '../solution/src/plan.ts';
import { renderProblems } from '../solution/src/report.ts';
import { vague } from '../solution/src/vague.ts';

const catalog = openCatalog(findRoot(import.meta.dirname));
console.log(renderProblems(checkPlan(vague, catalog)));
