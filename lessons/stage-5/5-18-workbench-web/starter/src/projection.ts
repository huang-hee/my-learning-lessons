import type { LogEntry, NodeId, RunView } from './contracts.ts';

const workflow: { id: NodeId; title: string }[] = [
  { id: 'ask', title: '检索制度' },
  { id: 'review', title: '人工确认' },
  { id: 'save', title: '生成报告' },
];

export function initialView(): RunView {
  return {
    status: 'idle',
    answer: '',
    citations: [],
    approval: null,
    report: null,
    issue: '',
    phase: null,
    nodes: workflow.map((node) => ({ ...node, state: 'ready' })),
  };
}

export function project(runId: string, entries: readonly LogEntry[], cutoff = Infinity): RunView {
  void runId;
  void entries;
  void cutoff;
  // 从事件前缀重建视图。工作流节点与审批状态也在这里更新。
  return initialView();
}
