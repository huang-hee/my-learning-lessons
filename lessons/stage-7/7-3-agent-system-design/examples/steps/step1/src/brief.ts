import type { Action, Scale } from './schema.ts';

/** 题面给的规模。费率沿用 4.1 的教学数字，转人工先按一成算 */
export const BRIEF: Scale = {
  employees: 3000,
  questionsPerDay: 10,
  workHours: 8,
  peakFactor: 5,
  secondsPerQuestion: 3,
  inputTokens: 2200,
  outputTokens: 400,
  documents: 20_000,
  chunksPerDocument: 30,
  dimensions: 1024,
  bytesPerDimension: 4,
  inputPrice: 2,
  outputPrice: 8,
  handOffShare: 0.1,
};

/** 追问：推广到整个集团。人分在各地，忙的时候错开，高峰比平均只高到 3 倍 */
export const FOLLOW_UP: Scale = {
  ...BRIEF,
  employees: 40_000,
  peakFactor: 3,
  documents: 300_000,
};

/** 从提问到有结论，最多 5 秒，排队也算。结论是回答，或者说清接下来谁会给他答案 */
export const DEADLINE_MS = 5000;

/** 能答的问题里，至少九成要在期限内答出来 */
export const ANSWERED_RATIO = 0.9;

/** 制度专员有几个，一人一天能处理几条待办。为了算题做的假设 */
export const SPECIALISTS = 5;
export const TODOS_PER_SPECIALIST = 100;

/** 模型服务商给的配额：每分钟 token 数。为了算题做的假设，真实的数到服务商后台查 */
export const TOKEN_QUOTA = 1_500_000;

/** 转到后台的问题，最晚多少秒要有答案 */
export const MAX_BACKLOG_SECONDS = 120;

/** 除了生成，其他动作平时要多少毫秒。上限要比它大，否则正常的请求也会被掐断 */
export const USUAL_MS: Record<Exclude<Action, 'generate'>, number> = {
  identify: 30,
  'wait-for-slot': 0,
  'pick-version': 30,
  retrieve: 200,
  'filter-readable': 20,
  'read-source': 100,
  'check-support': 400,
  'show-answer': 20,
};

/** 存下去向并回复用户，压测量出来要 200 毫秒 */
export const HAND_OFF_MS = 200;

/** 40 次生成的实测毫秒数：36 次不超过 2400，两次 3300，两次 5200 */
export const GENERATE_SAMPLES: number[] = [
  ...Array.from({ length: 36 }, (_, index) => 1350 + index * 30),
  3300,
  3300,
  5200,
  5200,
];
