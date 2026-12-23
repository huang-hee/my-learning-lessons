import { readDocument, toDocument } from '../solution/src/document.ts';
import { findUnfinished, rejectionText, validateConnection } from '../solution/src/rules.ts';
import {
  initialNodes,
  toFlowEdge,
  type Endpoints,
  type FlowEdge,
} from '../solution/src/workflow.ts';

/** 'region.decision → amount.previous' 写成四个字段 */
function ends(text: string): Endpoints {
  const [from, to] = text.split(' → ') as [string, string];
  const [source, sourceHandle] = from.split('.') as [string, string];
  const [target, targetHandle] = to.split('.') as [string, string];
  return { source, sourceHandle, target, targetHandle };
}

// #region scenes
const links: FlowEdge[] = [
  toFlowEdge('read', ends('policy.citation → region.citation')),
  toFlowEdge('check', ends('region.decision → amount.previous')),
  toFlowEdge('write', ends('amount.decision → draft.decision')),
];

for (const [scene, candidate] of [
  ['条款接到上游结论', 'policy.citation → amount.previous'],
  ['条款接到附加材料', 'policy.citation → draft.material'],
  ['同一对端口再连一次', 'policy.citation → region.citation'],
  ['同一对节点换一对端口', 'region.citation → amount.citation'],
  ['核对金额连回核对地区', 'amount.decision → region.previous'],
] as const) {
  const reason = validateConnection(ends(candidate), initialNodes, links);
  console.log(`${scene}：${reason ? rejectionText[reason] : '可以连接。'}`);
}
// #endregion scenes

// #region import-batch
const file = toDocument(initialNodes, [
  ...links,
  toFlowEdge('back', ends('amount.decision → region.previous')),
]);
const result = readDocument(JSON.stringify(file));
console.log(`把连回去的那条写进文件再导入：${result.ok ? '导入成功。' : result.message}`);

for (const line of findUnfinished(initialNodes, links)) console.log(`没完成：${line}`);
// #endregion import-batch
