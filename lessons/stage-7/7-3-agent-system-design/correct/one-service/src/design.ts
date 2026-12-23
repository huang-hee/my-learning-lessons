import type { Design, Scale } from './schema.ts';

const perSecond = ({ employees, questionsPerDay, workHours, peakFactor }: Scale) =>
  (employees * questionsPerDay * peakFactor) / workHours / 3600;

/** 只有一个服务，原文和待办都在同一个数据库；重启后不续做，标成失败并撤掉待办 */
export const design: Design = {
  components: [
    { id: '页面', kind: 'page', duty: '提问' },
    { id: '服务', kind: 'program', duty: '全部判断都在这里' },
    { id: '数据库', kind: 'store', duty: '原文、索引、问题、待办' },
    { id: '模型', kind: 'model', duty: '写草稿' },
    { id: '专员', kind: 'person', duty: '处理待办' },
  ],
  flows: [
    { from: '页面', to: '服务', carries: '问题' },
    { from: '服务', to: '数据库', carries: '查询和写入' },
    { from: '数据库', to: '服务', carries: '候选、原文' },
    { from: '服务', to: '模型', carries: '段落' },
    { from: '模型', to: '服务', carries: '草稿' },
    { from: '服务', to: '页面', carries: '回答' },
    { from: '服务', to: '专员', carries: '待办通知' },
  ],
  estimates: {
    peakPerSecond: perSecond,
    inFlight: (scale) => Math.ceil(perSecond(scale) * scale.secondsPerQuestion),
    // 系统提示和重试多算三成
    tokensPerMinute: (scale) =>
      perSecond(scale) * 60 * (scale.inputTokens + scale.outputTokens) * 1.3,
    // 向量之外，原文和索引结构再算一份
    indexBytes: (scale) =>
      scale.documents * scale.chunksPerDocument * scale.dimensions * scale.bytesPerDimension * 2,
    costPerDay: (scale) =>
      scale.employees *
      scale.questionsPerDay *
      ((scale.inputTokens / 1e6) * scale.inputPrice +
        (scale.outputTokens / 1e6) * scale.outputPrice),
    todosPerDay: (scale) => Math.ceil(scale.questionsPerDay * scale.handOffShare * scale.employees),
  },
  pipeline: [
    { do: 'pick-version', by: '服务', limitMs: 50 },
    { do: 'identify', by: '服务', limitMs: 50 },
    { do: 'wait-for-slot', by: '服务', limitMs: 500 },
    { do: 'retrieve', by: '服务', limitMs: 400 },
    { do: 'filter-readable', by: '服务', limitMs: 50 },
    { do: 'read-source', by: '服务', limitMs: 200 },
    { do: 'generate', by: '模型', limitMs: 2450 },
    { do: 'read-source', by: '服务', limitMs: 200 },
    { do: 'check-support', by: '服务', limitMs: 600 },
    { do: 'show-answer', by: '页面', limitMs: 50 },
  ],
  whenStuck: {
    noEvidence: 'hand-off',
    conflict: 'hand-off',
    timeout: 'finish-later',
    todoCarries: ['checked', 'reason', 'draft'],
    reserveMs: 400,
  },
  job: {
    steps: [
      'record-question',
      'reserve-budget',
      'run-pipeline',
      'settle-budget',
      'create-todo',
      'save-result',
      'finish',
    ],
    budgetKey: 'question-id',
    todoKey: 'question-id',
    afterRestart: 'mark-failed',
  },
  limits: {
    running: 20,
    runningPerDepartment: 5,
    pick: 'fewest-then-least-recent',
    queuePerDepartment: 100,
    whenFull: 'say-when-to-retry',
  },
  records: ['questionId', 'department', 'documentVersion', 'stepMs', 'tokens', 'outcome'],
  alerts: { 出错变多: { from: ['outcome'], when: '十分钟内一成问题没有答出来' } },
  failures: {
    'model-slow': { noticedBy: '服务', userSees: '还在查，好了通知你', alert: '出错变多' },
    'model-refuses-more': { noticedBy: '服务', userSees: '请在 20 秒后再问', alert: '出错变多' },
    'index-behind': { noticedBy: '服务', userSees: '没有找到依据', alert: '出错变多' },
    'permission-revoked': { noticedBy: '数据库', userSees: '没有找到依据', alert: '出错变多' },
    'process-restarted': { noticedBy: '服务', userSees: '出了问题，请重新提问', alert: '出错变多' },
  },
};
