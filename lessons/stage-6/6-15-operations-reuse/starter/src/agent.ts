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
  void a;
  void b;
  return false;
}
// #endregion match-citation

// #region run-agent
export function runAgent(
  template: AgentTemplate,
  request: Request,
  evidence: readonly Citation[],
): Run {
  void request;
  void evidence;
  const reason: ReviewReason = 'missing';
  return {
    templateVersion: template.version,
    decision: { kind: 'review', reason, queue: template.reviewQueue },
  };
}
// #endregion run-agent
