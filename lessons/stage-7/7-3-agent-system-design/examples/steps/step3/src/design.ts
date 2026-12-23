import type { Design, Estimates } from './schema.ts';

// 这是一份赶出来的初稿：能跑，但每一块都有毛病。照课文一块一块改对。

// #region estimates
const estimates: Estimates = {
  peakPerSecond: (scale) =>
    ((scale.employees * scale.questionsPerDay) / (scale.workHours * 3600)) * scale.peakFactor,

  inFlight: (scale) => estimates.peakPerSecond(scale) * scale.secondsPerQuestion,

  tokensPerMinute: (scale) =>
    estimates.peakPerSecond(scale) * 60 * (scale.inputTokens + scale.outputTokens),

  indexBytes: (scale) =>
    scale.documents * scale.chunksPerDocument * scale.dimensions * scale.bytesPerDimension,

  costPerDay: (scale) => {
    const oneQuestion =
      scale.inputTokens * scale.inputPrice + scale.outputTokens * scale.outputPrice;
    return (scale.employees * scale.questionsPerDay * oneQuestion) / 1_000_000;
  },

  todosPerDay: (scale) => scale.employees * scale.questionsPerDay * scale.handOffShare,
};
// #endregion estimates

// #region components
const components: Design['components'] = [
  { id: 'web', kind: 'page', duty: '提问、看进度和回答；不做权限判断' },
  { id: 'api', kind: 'program', duty: '认人、查权限、限流、收问题' },
  { id: 'answerer', kind: 'program', duty: '按固定顺序执行，决定能不能答；不相信模型的说法' },
  { id: 'index', kind: 'store', duty: '关键词和向量索引，只负责找候选' },
  { id: 'sources', kind: 'store', duty: '制度原文和版本，引用以它为准' },
  { id: 'model', kind: 'model', duty: '照候选段落写草稿；没有任何工具和权限' },
  { id: 'todos', kind: 'store', duty: '待办，一个问题最多一条' },
  { id: 'specialist', kind: 'person', duty: '制度专员，处理待办，对结论负责' },
];

const flows: Design['flows'] = [
  { from: 'web', to: 'api', carries: '问题、登录状态' },
  { from: 'api', to: 'answerer', carries: '问题编号、身份、能读的库、制度版本' },
  { from: 'answerer', to: 'index', carries: '问题、库和版本的范围' },
  { from: 'index', to: 'answerer', carries: '候选段落的位置和摘要' },
  { from: 'answerer', to: 'model', carries: '候选段落、回答的格式' },
  { from: 'model', to: 'answerer', carries: '草稿和它引用的段落' },
  { from: 'answerer', to: 'sources', carries: '库、文档、版本、身份' },
  { from: 'sources', to: 'answerer', carries: '原文' },
  { from: 'answerer', to: 'web', carries: '进度、核对过的回答和出处' },
  { from: 'answerer', to: 'todos', carries: '问题编号、原因、核对过的内容和出处' },
  { from: 'todos', to: 'specialist', carries: '待办' },
];
// #endregion components

// #region pipeline
const pipeline: Design['pipeline'] = [
  { do: 'identify', by: 'api', limitMs: 100 },
  { do: 'wait-for-slot', by: 'api', limitMs: 500 },
  { do: 'pick-version', by: 'api', limitMs: 100 },
  { do: 'retrieve', by: 'answerer', limitMs: 400 },
  { do: 'generate', by: 'model', limitMs: 2500 },
  { do: 'read-source', by: 'answerer', limitMs: 200 },
  { do: 'check-support', by: 'answerer', limitMs: 700 },
  { do: 'show-answer', by: 'answerer', limitMs: 100 },
];

const whenStuck: Design['whenStuck'] = {
  noEvidence: 'say-not-found',
  conflict: 'hand-off',
  timeout: 'finish-later',
  todoCarries: ['reason', 'checked'],
  reserveMs: 300,
};
// #endregion pipeline

// #region job
const job: Design['job'] = {
  steps: [
    'record-question',
    'reserve-budget',
    'run-pipeline',
    'save-result',
    'create-todo',
    'settle-budget',
    'finish',
  ],
  budgetKey: 'question-id',
  todoKey: 'question-id',
  afterRestart: 'run-again',
};
// #endregion job

// #region limits
const limits: Design['limits'] = {
  running: 24,
  runningPerDepartment: 8,
  pick: 'fewest-then-least-recent',
  queuePerDepartment: 150,
  whenFull: 'say-when-to-retry',
};
// #endregion limits

// #region records
const records: Design['records'] = ['questionId', 'sourceText'];

const alerts: Design['alerts'] = {};
// #endregion records

// #region failures
const failures: Design['failures'] = {
  'model-slow': { noticedBy: 'agent', userSees: '', alert: '' },
  'model-refuses-more': { noticedBy: 'agent', userSees: '', alert: '' },
  'index-behind': { noticedBy: 'agent', userSees: '', alert: '' },
  'permission-revoked': { noticedBy: 'agent', userSees: '', alert: '' },
  'process-restarted': { noticedBy: 'agent', userSees: '', alert: '' },
};
// #endregion failures

export const design: Design = {
  components,
  flows,
  estimates,
  pipeline,
  whenStuck,
  job,
  limits,
  records,
  alerts,
  failures,
};
