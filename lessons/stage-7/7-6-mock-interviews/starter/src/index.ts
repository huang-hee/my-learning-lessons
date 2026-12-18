export type RunEvent = { runId: string; seq: number } & (
  { kind: 'delta'; text: string } | { kind: 'completed' }
);

export type Replay = {
  cursor: number;
  text: string;
  status: 'incomplete' | 'complete';
};

// region replay
export function inspectReplay(runId: string, events: readonly RunEvent[]): Replay {
  const deltas = events.filter((event) => event.kind === 'delta');
  return {
    cursor: events.at(-1)?.seq ?? 0,
    text: deltas.map((event) => event.text).join(''),
    status: events.length ? 'complete' : 'incomplete',
  };
}
// endregion replay

export type PilotSample = {
  inScope: boolean;
  outcome: 'verified' | 'manual' | 'incorrect';
  unauthorizedExposure: boolean;
};

export type PilotDecision = {
  included: number;
  verified: number;
  decision: 'pause' | 'hold' | 'expand';
};

// region pilot
export function evaluatePilot(samples: readonly PilotSample[]): PilotDecision {
  const included = samples.length;
  const verified = samples.filter((sample) => sample.outcome === 'verified').length;
  return { included, verified, decision: verified * 5 >= included * 4 ? 'expand' : 'hold' };
}
// endregion pilot
