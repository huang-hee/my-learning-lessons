import type { LogEntry, NodeId, RunView } from './contracts.ts';

const titles: Record<NodeId, string> = {
  ask: '检索制度',
  review: '人工确认',
  save: '生成报告',
};

export function initialView(): RunView {
  return {
    status: 'idle',
    answer: '',
    citations: [],
    approval: null,
    report: null,
    issue: '',
    nodes: (Object.keys(titles) as NodeId[]).map((id) => ({
      id,
      title: titles[id],
      state: 'ready',
    })),
  };
}

export function project(runId: string, entries: readonly LogEntry[], cutoff = Infinity): RunView {
  void runId;
  void entries;
  void cutoff;
  // 截到第 cutoff 号事件为止，页面上该显示什么。timeline/timeline.ts 是 5.5 的时间线，可以直接用。
  return initialView();
}
