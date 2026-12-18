export type RunView = {
  runId: string;
  seq: number;
  text: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
};

export type StreamEvent = { runId: string; seq: number } & (
  | { type: 'delta'; text: string }
  | { type: 'other' }
  | { type: 'terminal'; status: Exclude<RunView['status'], 'running'> }
);

export type StreamResult = { view: RunView; resumeAfter: number | null };

// #region stream
export function receive(view: RunView, event: StreamEvent): StreamResult {
  if (event.runId !== view.runId || event.seq <= view.seq || view.status !== 'running') {
    return { view, resumeAfter: null };
  }
  if (event.seq !== view.seq + 1) {
    return { view, resumeAfter: view.seq };
  }
  return {
    view: {
      ...view,
      seq: event.seq,
      text: event.type === 'delta' ? view.text + event.text : view.text,
      status: event.type === 'terminal' ? event.status : view.status,
    },
    resumeAfter: null,
  };
}
// #endregion stream

export type Draft = { summary: string; evidence: string };
export type SavedDraft = { revision: string; blocks: Draft };
export type Recovery =
  | { kind: 'ready'; expectedRevision: string; blocks: Draft }
  | { kind: 'conflict'; base: SavedDraft; local: Draft; remote: SavedDraft };

// #region recovery
export function recoverDraft(base: SavedDraft, local: Draft, remote: SavedDraft): Recovery {
  const blocks = { ...remote.blocks };
  for (const key of ['summary', 'evidence'] as const) {
    const changedLocally = local[key] !== base.blocks[key];
    const changedRemotely = remote.blocks[key] !== base.blocks[key];
    if (changedLocally && changedRemotely && local[key] !== remote.blocks[key]) {
      return { kind: 'conflict', base, local, remote };
    }
    if (changedLocally) blocks[key] = local[key];
  }
  return { kind: 'ready', expectedRevision: remote.revision, blocks };
}
// #endregion recovery

export type RenderInput = {
  elapsedMs: number;
  maxWaitMs: number;
  pending: boolean;
  terminal: boolean;
  pinned: boolean;
};
export type RenderDecision = { commit: boolean; followTail: boolean };

// #region rendering
export function scheduleProjection(input: RenderInput): RenderDecision {
  const commit = input.pending && (input.terminal || input.elapsedMs >= input.maxWaitMs);
  return { commit, followTail: commit && input.pinned };
}
// #endregion rendering
