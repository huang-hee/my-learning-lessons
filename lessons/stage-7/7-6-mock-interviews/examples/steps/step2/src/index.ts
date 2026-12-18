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
  const ordered = events.filter((event) => event.runId === runId).sort((a, b) => a.seq - b.seq);
  let cursor = 0;
  let text = '';
  for (const event of ordered) {
    if (event.seq <= cursor) continue;
    if (event.seq !== cursor + 1) break;

    cursor = event.seq;
    if (event.kind === 'completed') return { cursor, text, status: 'complete' };
    text += event.text;
  }
  return { cursor, text, status: 'incomplete' };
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
  const includedSamples = samples.filter((sample) => sample.inScope);
  const included = includedSamples.length;
  const verified = includedSamples.filter((sample) => sample.outcome === 'verified').length;
  if (samples.some((sample) => sample.unauthorizedExposure)) {
    return { included, verified, decision: 'pause' };
  }
  const meetsGate = included >= 8 && verified * 5 >= included * 4;
  return { included, verified, decision: meetsGate ? 'expand' : 'hold' };
}
// endregion pilot
