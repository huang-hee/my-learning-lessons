import { evaluatePilot, inspectReplay, type PilotSample, type RunEvent } from './index.ts';

const events: RunEvent[] = [
  { runId: 'A', seq: 1, kind: 'delta', text: '每晚' },
  { runId: 'B', seq: 9, kind: 'delta', text: '上一条' },
  { runId: 'A', seq: 1, kind: 'delta', text: '每晚' },
  { runId: 'A', seq: 2, kind: 'delta', text: '650' },
  { runId: 'A', seq: 4, kind: 'completed' },
];
const missing: RunEvent = { runId: 'A', seq: 3, kind: 'delta', text: ' 元' };
const verified: PilotSample = {
  inScope: true,
  outcome: 'verified',
  unauthorizedExposure: false,
};
const manual: PilotSample = { ...verified, outcome: 'manual' };
const excluded: PilotSample = { ...manual, inScope: false };
const pilot = [...Array<PilotSample>(6).fill(verified), manual, manual, excluded];

console.log('① 结束事件先到，缺口随后补齐');
console.log(JSON.stringify(inspectReplay('A', events)));
console.log(JSON.stringify(inspectReplay('A', [...events, missing])));
console.log('② 试点基线与次轮证据');
console.log(JSON.stringify(evaluatePilot(pilot)));
console.log(JSON.stringify(evaluatePilot([...pilot, verified, verified])));
console.log('③ 即使可扩围，发现未授权披露就暂停');
console.log(
  JSON.stringify(
    evaluatePilot([...pilot, verified, verified, { ...excluded, unauthorizedExposure: true }]),
  ),
);
