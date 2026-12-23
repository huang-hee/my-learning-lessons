import type { Design, Estimates } from './schema.ts';

// 这是一份赶出来的初稿：能跑，但每一块都有毛病。照课文一块一块改对。

// #region components
const components: Design['components'] = [
  {
    id: 'page',
    side: 'browser',
    duty: '读地址栏，决定打开哪张图、看哪次运行；不碰图的内容',
    writes: ['openGraph'],
    reads: [],
  },
  {
    id: 'canvas',
    side: 'browser',
    duty: '画节点和连线，把拖动和连线报给 editor；自己不存图',
    writes: [],
    reads: ['draftGraph', 'selection', 'viewport', 'nodeStatus'],
  },
  {
    id: 'editor',
    side: 'browser',
    duty: '图的唯一写入者：应用变更、记撤销、判断连线能不能接',
    writes: ['draftGraph', 'history', 'selection', 'viewport'],
    reads: ['savedGraph', 'openGraph'],
  },
  {
    id: 'saver',
    side: 'browser',
    duty: '攒改动、带版本保存、处理冲突；不决定图长什么样',
    writes: [],
    reads: ['draftGraph', 'savedGraph'],
  },
  {
    id: 'projection',
    side: 'browser',
    duty: '按序号把运行事件算成节点状态；不发请求',
    writes: ['nodeStatus'],
    reads: ['runEvents'],
  },
  {
    id: 'graphs',
    side: 'server',
    duty: '存图和版本，保存前核对版本',
    writes: ['savedGraph'],
    reads: ['draftGraph'],
  },
  {
    id: 'runs',
    side: 'server',
    duty: '按发起时的那一版图执行，写事件',
    writes: ['runEvents'],
    reads: ['savedGraph', 'openGraph'],
  },
];
// #endregion components

// #region flows
const flows: Design['flows'] = [
  { from: 'page', to: 'editor', carries: ['openGraph'] },
  { from: 'editor', to: 'canvas', carries: ['draftGraph', 'selection', 'viewport'] },
  { from: 'editor', to: 'saver', carries: ['draftGraph'] },
  { from: 'saver', to: 'graphs', carries: ['draftGraph'] },
  { from: 'graphs', to: 'saver', carries: ['savedGraph'] },
  { from: 'saver', to: 'editor', carries: ['savedGraph'] },
  { from: 'graphs', to: 'runs', carries: ['savedGraph'] },
  { from: 'page', to: 'runs', carries: ['openGraph'] },
  { from: 'runs', to: 'projection', carries: ['runEvents'] },
  { from: 'projection', to: 'canvas', carries: ['nodeStatus'] },
];

const homes: Design['homes'] = {
  savedGraph: 'server',
  draftGraph: 'device',
  history: 'memory',
  selection: 'memory',
  viewport: 'device',
  openGraph: 'address',
  runEvents: 'server',
  nodeStatus: 'events',
};
// #endregion flows

// #region estimates
const estimates: Estimates = {
  archiveBytes: (scale) => scale.nodes * scale.nodeBytes + scale.edges * scale.edgeBytes,

  fullSaveBytesPerSecond: (scale) =>
    (scale.editors * estimates.archiveBytes(scale)) / scale.autosaveSeconds,

  sharedHistoryBytes: (scale) => {
    const oneStep =
      (scale.nodes + scale.edges) * scale.refBytes + scale.nodesPerStep * scale.nodeBytes;
    return scale.undoSteps * oneStep;
  },

  replayEvents: (scale) => scale.eventsPerSecond * scale.offlineSeconds,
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
