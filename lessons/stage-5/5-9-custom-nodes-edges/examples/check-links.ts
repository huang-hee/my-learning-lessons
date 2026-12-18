import { importEdges } from '../solution/src/importEdges.ts';
import { rejectionText, validateConnection } from '../solution/src/rules.ts';
import {
  amountToNotice,
  initialNodes,
  noticeToRegion,
  policyToRegion,
  regionToAmount,
  toEdge,
} from '../solution/src/workflow.ts';

const accepted = [policyToRegion, regionToAmount, amountToNotice];

// #region add-return-edge
const wrongType = { ...policyToRegion, targetHandle: 'previous' };
for (const [label, candidate] of [
  ['第 1 幕 · 条款接到结论输入', wrongType],
  ['第 2 幕 · 重复连接住宿条款', policyToRegion],
  ['第 3 幕 · 通知回连核对地区', noticeToRegion],
] as const) {
  const error = validateConnection(candidate, initialNodes, accepted.map(toEdge));
  console.log(`${label}：${error ? rejectionText[error] : '允许连接。'}`);
}
// #endregion add-return-edge

// #region same-graph-import
const result = importEdges(JSON.stringify([...accepted, noticeToRegion]), initialNodes);
console.log(`第 4 幕 · 导入同一批连线：${result.ok ? '导入成功。' : result.message}`);
// #endregion same-graph-import
