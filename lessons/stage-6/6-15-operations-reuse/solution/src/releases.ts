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
  const retained = [release.pilot.version, release.previous?.version, release.stable.version];
  if (
    candidate.id !== release.pilot.id ||
    !candidate.version.trim() ||
    retained.includes(candidate.version)
  ) {
    return { release, failures: ['candidate-version'] };
  }
  const replay = toReplayCase(feedback, release.pilot.reviewQueue);
  if (
    !replay ||
    feedback.report.observed.templateVersion !== release.pilot.version ||
    !decisionMatches(
      runAgent(release.pilot, replay.request, evidence).decision,
      feedback.report.observed.decision,
    )
  ) {
    return { release, failures: ['feedback-not-reproduced'] };
  }
  if (!baseline.some(({ expected }) => expected.kind === 'draft')) {
    return { release, failures: ['missing-baseline'] };
  }
  const failures = [...baseline, replay]
    .filter(
      ({ request, expected }) =>
        !decisionMatches(runAgent(candidate, request, evidence).decision, expected),
    )
    .map(({ id }) => id);
  if (failures.length > 0) return { release, failures };
  return { release: { ...release, previous: release.pilot, pilot: candidate }, failures };
}
// #endregion promote

// #region rollback
export function rollback(release: Release): Release {
  if (!release.previous) return release;
  return { stable: release.stable, pilot: release.previous };
}
// #endregion rollback
