// region vague
/** 很多复盘长这样：读着通顺，三个月后什么也查不出来 */
export const vague = {
  title: '工作台项目复盘',
  scope: '整个项目',
  role: 'agent-frontend',
  decisions: [
    {
      question: '为什么用 SSE？',
      options: ['SSE'],
      choice: 'SSE',
      reason: '更加稳定，体验更好',
      cost: '无',
      revisit: '以后',
      evidence: ['2.19 的测试都过了'],
    },
  ],
  claims: [{ claim: '系统能扛住高并发。', status: 'verified', evidence: ['2.19'] }],
  risks: [{ risk: '模型可能限流。' }],
  products: [],
  nextSteps: [{ id: 'N1', action: '持续优化性能', owner: '大家', doneWhen: '体验提升' }],
};
// endregion vague
