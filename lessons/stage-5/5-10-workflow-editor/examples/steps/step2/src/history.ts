import { move, samePositions, type Point, type Workflow } from './workflow.ts';

export type History = Readonly<{
  past: readonly Workflow[];
  present: Workflow;
  future: readonly Workflow[];
  dragStart?: Workflow;
}>;

export type Edit =
  | { type: 'commit'; update: (graph: Workflow) => Workflow }
  | { type: 'undo' | 'redo' | 'beginDrag' | 'endDrag' }
  | { type: 'positions'; positions: ReadonlyMap<string, Point> };

export function start(present: Workflow): History {
  return { past: [], present, future: [] };
}

// #region branches
export function commit(state: History, next: Workflow): History {
  if (state.present === next) return state;
  return { past: [...state.past, state.present], present: next, future: [] };
}

export function undo(state: History): History {
  const previous = state.past.at(-1);
  if (!previous) return state;
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function redo(state: History): History {
  const [next, ...future] = state.future;
  if (!next) return state;
  return { past: [...state.past, state.present], present: next, future };
}
// #endregion branches

// #region edit
export function edit(state: History, action: Edit): History {
  if (action.type === 'beginDrag') {
    return state.dragStart ? state : { ...state, dragStart: state.present };
  }
  if (action.type === 'positions') {
    const next = move(state.present, action.positions);
    return state.dragStart ? { ...state, present: next } : commit(state, next);
  }
  if (action.type === 'endDrag') {
    if (!state.dragStart) return state;
    const baseline = { past: state.past, present: state.dragStart, future: state.future };
    return samePositions(baseline.present, state.present)
      ? baseline
      : commit(baseline, state.present);
  }

  if (state.dragStart) return state;
  if (action.type === 'undo') return undo(state);
  if (action.type === 'redo') return redo(state);
  if (action.type === 'commit') return commit(state, action.update(state.present));
  return state;
}
// #endregion edit
