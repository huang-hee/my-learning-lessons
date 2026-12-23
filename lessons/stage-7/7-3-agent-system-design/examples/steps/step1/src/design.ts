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
  { id: 'web', kind: 'page', duty: '提问和显示回答' },
  { id: 'agent', kind: 'model', duty: '查资料、判断权限、回答' },
  { id: 'index', kind: 'store', duty: '向量索引' },
];

const flows: Design['flows'] = [
  { from: 'web', to: 'agent', carries: '问题' },
  { from: 'agent', to: 'index', carries: '问题' },
  { from: 'index', to: 'agent', carries: '段落' },
  { from: 'agent', to: 'web', carries: '回答' },
];
// #endregion components

// #region pipeline
const pipeline: Design['pipeline'] = [
  { do: 'retrieve', by: 'agent', limitMs: 1000 },
  { do: 'generate', by: 'agent', limitMs: 5000 },
  { do: 'show-answer', by: 'agent', limitMs: 100 },
];

const whenStuck: Design['whenStuck'] = {
  noEvidence: 'show-anyway',
  conflict: 'show-anyway',
  timeout: 'show-anyway',
  todoCarries: [],
  reserveMs: 0,
};
// #endregion pipeline

// #region job
const job: Design['job'] = {
  steps: ['reserve-budget', 'run-pipeline', 'create-todo', 'finish'],
  budgetKey: 'none',
  todoKey: 'none',
  afterRestart: 'leave-it',
};
// #endregion job

// #region limits
const limits: Design['limits'] = {
  running: 100,
  runningPerDepartment: 100,
  pick: 'first-come',
  queuePerDepartment: 10_000,
  whenFull: 'queue-anyway',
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
