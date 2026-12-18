import { matchesCitation, runAgent } from './agent.ts';
import type { AgentTemplate, Citation, Decision, ReplayCase } from './contracts.ts';
import { toReplayCase, type ConfirmedException } from './feedback.ts';

export interface Release {
  stable: AgentTemplate;
  pilot: AgentTemplate;
  previous?: AgentTemplate;
}

export interface Promotion {
  release: Release;
  failures: readonly string[];
}

export function templateFor(release: Release, cohort: 'pilot' | 'stable'): AgentTemplate {
  return release[cohort];
}

// #region compare
export function decisionMatches(actual: Decision, expected: Decision): boolean {
  if (actual.kind === 'review' && expected.kind === 'review') {
    return actual.reason === expected.reason && actual.queue === expected.queue;
  }
  if (actual.kind === 'draft' && expected.kind === 'draft') {
    return (
      matchesCitation(actual.citation, expected.citation) &&
      actual.citation.excerpt === expected.citation.excerpt
    );
  }
  return false;
}
// #endregion compare

// #region promote
export function promote(
  release: Release,
  candidate: AgentTemplate,
  feedback: ConfirmedException,
  baseline: readonly ReplayCase[],
  evidence: readonly Citation[],
): Promotion {
  void candidate;
  void feedback;
  void baseline;
  void evidence;
  void toReplayCase;
  void runAgent;
  return { release, failures: ['not-implemented'] };
}
// #endregion promote

// #region rollback
export function rollback(release: Release): Release {
  return release;
}
// #endregion rollback
