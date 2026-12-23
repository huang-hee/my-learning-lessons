import type { Design, Estimates } from './schema.ts';

// 这是一份赶出来的初稿：能跑，但每一块都有毛病。照课文一块一块改对。

// #region components
const components: Design['components'] = [
  {
    id: 'canvas',
    side: 'browser',
    duty: '画图、存图、显示运行状态',
    writes: ['draftGraph', 'savedGraph', 'history', 'selection', 'viewport', 'nodeStatus'],
    reads: ['openGraph', 'runEvents'],
  },
  {
    id: 'server',
    side: 'server',
    duty: '保存和执行',
    writes: ['savedGraph', 'runEvents'],
    reads: ['draftGraph'],
  },
];
// #endregion components

// #region flows
const flows: Design['flows'] = [
  { from: 'canvas', to: 'server', carries: ['draftGraph'] },
  { from: 'websocket', to: 'canvas', carries: ['runEvents'] },
];

const homes: Design['homes'] = {
  savedGraph: 'server',
  draftGraph: 'memory',
  history: 'memory',
  selection: 'server',
  viewport: 'server',
  openGraph: 'memory',
  runEvents: 'memory',
  nodeStatus: 'memory',
};
// #endregion flows

// #region estimates
const estimates: Estimates = {
  archiveBytes: () => 0,
  fullSaveBytesPerSecond: () => 0,
  sharedHistoryBytes: () => 0,
  replayEvents: () => 0,
};
// #endregion estimates

// #region endpoints
const endpoints: Design['endpoints'] = {
  'load-graph': {
    method: 'GET',
    path: '/graphs/:graphId',
    sends: { graphId: 'address' },
    returns: ['graph'],
    errors: {},
  },
  'save-graph': {
    method: 'PUT',
    path: '/graphs/:graphId',
    sends: { graphId: 'address', graph: 'draft' },
    returns: [],
    errors: {},
  },
  'start-run': {
    method: 'POST',
    path: '/graphs/:graphId/runs',
    sends: { graphId: 'address' },
    returns: ['runId'],
    errors: {},
  },
  'load-run': {
    method: 'GET',
    path: '/runs/:runId',
    sends: { runId: 'start-run.runId' },
    returns: [],
    errors: {},
  },
  'run-events': {
    method: 'GET',
    path: '/runs/:runId/events',
    sends: { runId: 'start-run.runId' },
    returns: ['nodeId', 'nodeState'],
    errors: {},
  },
};
// #endregion endpoints

// #region recovery
const recovery: Design['recovery'] = {
  conflict: ['put-force'],
  lostReply: ['put-if-match'],
};
// #endregion recovery

// #region run-view
const runView: Design['runView'] = {
  onGap: 'skip-missing',
  refetchFrom: 'last-received',
  onRepeat: 'apply',
  afterEnd: 'apply',
  neverFound: 'keep-waiting',
};
// #endregion run-view

// #region when-down
const whenDown: Design['whenDown'] = {
  'graph-service': { stops: ['edit', 'undo', 'save', 'start-run', 'watch-run'], tells: '出错了' },
  'run-service': { stops: ['edit', 'undo', 'save', 'start-run', 'watch-run'], tells: '出错了' },
  'event-stream': { stops: ['edit', 'undo', 'save', 'start-run', 'watch-run'], tells: '出错了' },
};
// #endregion when-down

export const design: Design = {
  components,
  flows,
  homes,
  estimates,
  endpoints,
  recovery,
  runView,
  whenDown,
};
