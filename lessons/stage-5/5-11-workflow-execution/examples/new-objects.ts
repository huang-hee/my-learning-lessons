// 两百个步骤的流程跑一遍：状态写进节点数组，和卡片自己取，各要换掉多少个对象。
import { applyEvent } from '../solution/src/shared/apply.ts';
import { blankNode, type Run, type RunEvent } from '../solution/src/shared/contract.ts';

const SIZE = 200;
const LINES = 20; // 每个步骤的日志行数
const ids = Array.from({ length: SIZE }, (_, index) => `step-${index}`);

const at = '2026-09-01T08:00:00.000Z';
const events: RunEvent[] = ids.flatMap((node_id, index) => [
  {
    seq: index * 2 + 1,
    run_id: 'r',
    type: 'node.started',
    at,
    data: { node_id, inputs: {}, attempt: 1 },
  },
  { seq: index * 2 + 2, run_id: 'r', type: 'node.completed', at, data: { node_id, outputs: {} } },
]);

let run: Run = {
  id: 'r',
  workflow_id: 'big',
  workflow_version: 1,
  input: {},
  nodes: Object.fromEntries(ids.map((id) => [id, blankNode])),
  root_id: 'r',
  created_at: at,
  retry_of: null,
  status: 'running',
  output: null,
  error: null,
  ended_at: null,
  last_seq: 0,
};

// #region count
let rebuilt = 0; // 每次都 nodes.map(node => ({ ...node, data: { ...node.data, status } }))
let changed = 0; // 卡片各取 run.nodes[id]，数取到的对象变了几次
for (const event of events) {
  const next = applyEvent(run, event);
  rebuilt += ids.length;
  changed += ids.filter((id) => next.nodes[id] !== run.nodes[id]).length;
  run = next;
}
console.log(`${events.length} 个事件，状态写进节点数组：换掉 ${rebuilt} 个节点对象`);
console.log(`${events.length} 个事件，卡片自己取：取到的对象变了 ${changed} 次`);
console.log(`再把 ${SIZE * LINES} 行日志也写进节点数组：又换掉 ${SIZE * LINES * ids.length} 个`);
// #endregion count
