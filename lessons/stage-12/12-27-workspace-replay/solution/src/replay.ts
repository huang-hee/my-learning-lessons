import type { Run } from './model.ts';

export function replaySnapshot(run: Run) {
  return run.agentSnapshot;
}
