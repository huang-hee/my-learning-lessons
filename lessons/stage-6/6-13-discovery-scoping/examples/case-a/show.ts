// 把案例 A 的三张表打印成给业务方看的文档
import { renderAssessment, renderEvidence, renderScope } from '../../solution/src/render.ts';
import { scenarios } from './assessment.ts';
import { conflicts, evidence } from './evidence.ts';
import { scope } from './scope.ts';

console.log(renderEvidence(evidence, conflicts));
console.log(renderAssessment(scenarios));
console.log(renderScope(scope));
