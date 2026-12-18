import { move, type Point, type Workflow } from './workflow.ts';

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
  return { ...state, present: next };
}

export function undo(state: History): History {
  return state;
}

export function redo(state: History): History {
  return state;
}
// #endregion branches

// #region edit
export function edit(state: History, action: Edit): History {
  if (action.type === 'positions') return commit(state, move(state.present, action.positions));
  if (action.type === 'undo') return undo(state);
  if (action.type === 'redo') return redo(state);
  if (action.type === 'commit') return commit(state, action.update(state.present));
  return state;
}
// #endregion edit
