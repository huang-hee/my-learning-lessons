// 4.16 的执行器录下来的几次运行。录制的脚本是 fixtures/record.py。
import type { FlowDocument } from '../solution/src/shared/document.ts';
import type { NodeRun, Run, RunEvent } from '../solution/src/shared/contract.ts';
import content from './fixtures/runs.json' with { type: 'json' };

type Changes = Partial<Omit<Run, 'nodes'>> & { nodes?: Record<string, NodeRun> };
type Raw = {
  title: string;
  graph: 'flow' | 'asking';
  run: Run;
  steps: { event: RunEvent; changes: Changes }[];
};

export type Recorded = {
  title: string;
  graph: FlowDocument;
  events: RunEvent[];
  /** 第 n 个事件之后的运行，第 0 个是还没开始时的 */
  runs: Run[];
};

const graphs = content.graphs as unknown as Record<Raw['graph'], FlowDocument>;
export const flow = graphs.flow;

export const recorded: Recorded[] = (content.runs as unknown as Raw[]).map((raw) => {
  const runs = [raw.run];
  for (const { changes } of raw.steps) {
    const last = runs.at(-1)!;
    runs.push({ ...last, ...changes, nodes: { ...last.nodes, ...changes.nodes } });
  }
  return {
    title: raw.title,
    graph: graphs[raw.graph],
    events: raw.steps.map(({ event }) => event),
    runs,
  };
});

export function recordedRun(title: string): Recorded {
  return recorded.find((item) => item.title === title)!;
}
