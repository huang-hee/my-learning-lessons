import type { Design, Scale } from './schema.ts';

const archive = ({ nodes, edges, nodeBytes, edgeBytes }: Scale) =>
  Math.round((nodes * nodeBytes + edges * edgeBytes) * 1.2);

/** 框少一半：浏览器三个，服务端一个。协议外壳按两成算进估算 */
export const design: Design = {
  components: [
    { id: '外壳', side: 'browser', duty: '管地址栏', writes: ['openGraph'], reads: [] },
    {
      id: '编辑区',
      side: 'browser',
      duty: '画布、撤销和保存在一个模块里',
      writes: ['draftGraph', 'history', 'selection', 'viewport'],
      reads: ['savedGraph', 'openGraph', 'nodeStatus'],
    },
    {
      id: '运行面板',
      side: 'browser',
      duty: '收事件，算节点状态',
      writes: ['nodeStatus'],
      reads: ['runEvents', 'openGraph'],
    },
    {
      id: '后端',
      side: 'server',
      duty: '一个服务，存图也执行',
      writes: ['savedGraph', 'runEvents'],
      reads: ['draftGraph'],
    },
  ],
  flows: [
    { from: '外壳', to: '编辑区', carries: ['openGraph'] },
    { from: '外壳', to: '运行面板', carries: ['openGraph'] },
    { from: '编辑区', to: '后端', carries: ['draftGraph'] },
    { from: '后端', to: '编辑区', carries: ['savedGraph'] },
    { from: '后端', to: '运行面板', carries: ['runEvents'] },
    { from: '运行面板', to: '编辑区', carries: ['nodeStatus'] },
  ],
  homes: {
    savedGraph: 'server',
    draftGraph: 'device',
    history: 'device',
    selection: 'address',
    viewport: 'address',
    openGraph: 'address',
    runEvents: 'server',
    nodeStatus: 'server',
  },
  estimates: {
    archiveBytes: archive,
    fullSaveBytesPerSecond: (scale) => (archive(scale) / scale.autosaveSeconds) * scale.editors,
    sharedHistoryBytes: ({ nodes, edges, refBytes, undoSteps }) =>
      undoSteps * (nodes + edges) * refBytes,
    replayEvents: ({ eventsPerSecond, offlineSeconds }) => eventsPerSecond * offlineSeconds,
  },
  endpoints: {
    'load-graph': {
      method: 'GET',
      path: '/api/graph',
      sends: { graphId: 'address' },
      returns: ['graph', 'version'],
      errors: { 404: '回列表' },
    },
    'save-graph': {
      method: 'POST',
      path: '/api/graph/save',
      sends: {
        graphId: 'address',
        graph: 'draft',
        baseVersion: ['save-graph.version', 'load-graph.version'],
      },
      returns: ['version'],
      errors: { 409: '比较两版' },
    },
    'start-run': {
      method: 'POST',
      path: '/api/run',
      sends: {
        graphId: 'address',
        version: ['save-graph.version', 'load-graph.version'],
        idempotencyKey: 'new-key',
      },
      returns: ['runId'],
      errors: {},
    },
    'load-run': {
      method: 'GET',
      path: '/api/run',
      sends: { runId: 'address' },
      returns: ['nodeStates', 'lastSeq'],
      errors: {},
    },
    'run-events': {
      method: 'GET',
      path: '/api/run/events',
      sends: { runId: 'address', afterSeq: 'run-events.seq' },
      returns: ['seq', 'nodeId', 'nodeState'],
      errors: {},
    },
  },
  recovery: {
    conflict: ['read-latest', 'ask-user', 'put-if-match'],
    lostReply: ['read-latest', 'ask-user', 'put-if-match'],
  },
  runView: {
    onGap: 'stop-and-refetch',
    refetchFrom: 'start',
    onRepeat: 'ignore',
    afterEnd: 'ignore',
    neverFound: 'show-unknown',
  },
  whenDown: {
    'graph-service': { stops: ['save', 'start-run'], tells: '先存在本机' },
    'run-service': { stops: ['start-run', 'watch-run'], tells: '运行服务暂时不可用' },
    'event-stream': { stops: ['watch-run'], tells: '进度正在重连' },
  },
};
