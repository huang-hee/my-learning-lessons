// #region rail-template
import { runAgent } from './agent.ts';
import type { AgentTemplate, Citation, Request } from './contracts.ts';

const locator = {
  library: 'travel',
  document: 'transport-policy',
  revision: 1,
  clause: 'TRANSPORT-02',
};
const railEvidence: Citation = { ...locator, excerpt: '高铁只可报销二等座。' };
const railTemplate: AgentTemplate = {
  id: 'rail-draft',
  version: 'rail-1',
  reviewQueue: '交通值班',
  rules: [{ topic: 'rail', citation: locator, exceptionTerms: ['一等座'] }],
};
// #endregion rail-template

// #region rail-rehearsal
const ordinary: Request = {
  topic: 'rail',
  question: '高铁能报什么座位？',
  allowedLibraries: ['travel'],
};
const cases = [
  ['普通', ordinary, [railEvidence]],
  ['例外', { ...ordinary, question: '能报一等座吗？' }, [railEvidence]],
  ['无权限', { ...ordinary, allowedLibraries: ['finance'] }, [railEvidence]],
  ['缺证', ordinary, []],
] as const;

for (const [label, request, evidence] of cases) {
  const { templateVersion, decision } = runAgent(railTemplate, request, evidence);
  const result =
    decision.kind === 'draft'
      ? `${decision.citation.library}/${decision.citation.document}@${decision.citation.revision}#${decision.citation.clause}｜${decision.citation.excerpt}`
      : `${decision.reason}｜${decision.queue}`;
  console.log(`${label}｜${templateVersion}｜${result}`);
}
// #endregion rail-rehearsal
