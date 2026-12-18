import type { Portfolio } from './report.ts';

// region story
const story = {
  title: '差旅制度核对',
  problem: '申请人拿着旧住宿标准问现在能报多少，财务需要核对现行条款再答复。',
  decision: '',
  myWork: '',
  reused: '',
  limits: '',
};
// endregion story

// region evidence
const evidence: Pick<Portfolio, 'scope' | 'evidence'> = {
  scope: 'unknown',
  evidence: [],
};
// endregion evidence

// region live
const live: Portfolio['live'] = [];
// endregion live

// region fallback
const fallback: Portfolio['fallback'] = [];
// endregion fallback

export const portfolio: Portfolio = { ...story, ...evidence, live, fallback };
