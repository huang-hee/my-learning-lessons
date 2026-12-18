import type { Workflow } from './workflow.ts';

// #region duplicate
export function duplicate(graph: Workflow, selection: ReadonlySet<string>): Workflow {
  void selection;
  return graph;
}
// #endregion duplicate

// #region layers
// #endregion layers

// #region layout
export function layout(graph: Workflow): Workflow {
  return graph;
}
// #endregion layout
