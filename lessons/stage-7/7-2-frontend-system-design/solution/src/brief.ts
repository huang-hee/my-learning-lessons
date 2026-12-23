import type { Scale } from './schema.ts';

/** 题面给的规模 */
export const BRIEF: Scale = {
  nodes: 1000,
  edges: 3000,
  nodeBytes: 400,
  edgeBytes: 120,
  undoSteps: 100,
  nodesPerStep: 5,
  refBytes: 8,
  editors: 200,
  autosaveSeconds: 10,
  eventsPerSecond: 30,
  offlineSeconds: 600,
};

/** 追问：图大了十倍，人多了五倍，自动保存放宽到半分钟 */
export const FOLLOW_UP: Scale = {
  ...BRIEF,
  nodes: 10_000,
  edges: 30_000,
  editors: 1000,
  autosaveSeconds: 30,
  offlineSeconds: 3600,
};
