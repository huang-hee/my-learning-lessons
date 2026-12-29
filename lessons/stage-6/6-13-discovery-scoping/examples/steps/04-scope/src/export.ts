import { mkdirSync, writeFileSync } from 'node:fs';
import { scenarios } from './assessment.ts';
import { conflicts, evidence } from './evidence.ts';
import { renderAssessment, renderEvidence, renderScope } from './render.ts';
import { scope } from './scope.ts';

const out = new URL('../out/', import.meta.url);
mkdirSync(out, { recursive: true });
for (const [name, text] of [
  ['访谈证据.md', renderEvidence(evidence, conflicts)],
  ['场景评估表.md', renderAssessment(scenarios)],
  ['范围说明.md', renderScope(scope)],
] as const) {
  writeFileSync(new URL(name, out), text);
  console.log(`写好了 out/${name}`);
}
