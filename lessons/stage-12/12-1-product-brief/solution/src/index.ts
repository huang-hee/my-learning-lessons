// region records
export type Journey = 'knowledge-answer' | 'approved-task' | 'enterprise-webhook';

/** 一次请求的结果。前两种是正确应答，中间两种是预期的拒绝，最后两种是服务没做到 */
export type Outcome =
  'completed' | 'waiting_approval' | 'invalid_input' | 'auth_denied' | 'timeout' | 'server_error';

export interface RequestRecord {
  requestId: string;
  /** 这次请求属于哪个运行。请求在创建运行之前就被拒绝时是 null */
  runId: string | null;
  journey: Journey;
  /** 同一个运行第几次尝试，从 1 开始 */
  attempt: number;
  outcome: Outcome;
  /** 客户端从发出请求到收到入口应答，单位毫秒 */
  durationMs: number;
  /** 模型、检索和分摊的费用，单位微元：1 元 = 1,000,000 微元 */
  costMicros: number;
}
// endregion records

// region availability
/** 请求本身不合格：输入写错了，或者本来就该拒绝 */
const EXCLUDED: ReadonlySet<Outcome> = new Set(['invalid_input', 'auth_denied']);
/** 应答符合接口约定。停在「等待审批」也是约定好的结果 */
const CORRECT: ReadonlySet<Outcome> = new Set(['completed', 'waiting_approval']);

/** 可用性：正确应答数 ÷ 合格请求数，0～1 之间；一条合格请求都没有时返回 null */
export function availability(records: readonly RequestRecord[]): number | null {
  const eligible = records.filter((record) => !EXCLUDED.has(record.outcome));
  if (eligible.length === 0) return null;
  const correct = eligible.filter((record) => CORRECT.has(record.outcome));
  return correct.length / eligible.length;
}
// endregion availability

// region p95
/** 正确应答的 P95 耗时，单位毫秒；没有正确应答时返回 null */
export function p95(records: readonly RequestRecord[]): number | null {
  const times = records
    .filter((record) => CORRECT.has(record.outcome))
    .map((record) => record.durationMs)
    .sort((a, b) => a - b);
  // 第 n 个在下标 n - 1；数组是空的时候取到 undefined
  return times[Math.ceil(times.length * 0.95) - 1] ?? null;
}
// endregion p95

// region unit-cost
export interface JourneyCost {
  /** 这条旅程一共花了多少，失败和重试都算 */
  totalMicros: number;
  /** 做成了几个运行 */
  completedRuns: number;
  /** 平均做成一次花多少；一次都没做成时是 null */
  microsPerCompletion: number | null;
}

export function unitCost(records: readonly RequestRecord[], journey: Journey): JourneyCost {
  const own = records.filter((record) => record.journey === journey);
  const totalMicros = own.reduce((sum, record) => sum + record.costMicros, 0);
  const completed = own.filter((record) => record.outcome === 'completed');
  const completedRuns = new Set(completed.map((record) => record.runId)).size;
  return {
    totalMicros,
    completedRuns,
    microsPerCompletion: completedRuns === 0 ? null : totalMicros / completedRuns,
  };
}
// endregion unit-cost
