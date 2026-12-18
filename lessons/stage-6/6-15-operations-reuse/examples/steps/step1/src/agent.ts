import type {
  AgentTemplate,
  Citation,
  CitationKey,
  Request,
  ReviewReason,
  Run,
} from './contracts.ts';

// #region match-citation
export function matchesCitation(a: CitationKey, b: CitationKey): boolean {
  return (
    a.library === b.library &&
    a.document === b.document &&
    a.revision === b.revision &&
    a.clause === b.clause
  );
}
// #endregion match-citation

// #region run-agent
export function runAgent(
  template: AgentTemplate,
  request: Request,
  evidence: readonly Citation[],
): Run {
  const review = (reason: ReviewReason): Run => ({
    templateVersion: template.version,
    decision: { kind: 'review', reason, queue: template.reviewQueue },
  });
  const rule = template.rules.find(({ topic }) => topic === request.topic);
  if (!rule) return review('unknown-topic');
  if (!request.allowedLibraries.includes(rule.citation.library)) return review('forbidden');
  if (rule.exceptionTerms.some((term) => term !== '' && request.question.includes(term))) {
    return review('exception');
  }

  const matches = evidence.filter((item) => matchesCitation(item, rule.citation));
  if (matches.length > 1) return review('conflict');
  const citation = matches[0];
  if (!citation?.excerpt.trim()) return review('missing');
  return {
    templateVersion: template.version,
    decision: { kind: 'draft', citation },
  };
}
// #endregion run-agent
