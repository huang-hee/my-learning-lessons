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

interface Tally {
  eligible: number;
  times: number[];
}

/** 只走一遍，把可用性和 P95 要的东西一起数出来 */
function tally(records: readonly RequestRecord[]): Tally {
  const result: Tally = { eligible: 0, times: [] };
  for (const { outcome, durationMs } of records) {
    switch (outcome) {
      case 'invalid_input':
      case 'auth_denied':
        break;
      case 'completed':
      case 'waiting_approval':
        result.times.push(durationMs);
        result.eligible += 1;
        break;
      default:
        result.eligible += 1;
    }
  }
  return result;
}

export function availability(records: readonly RequestRecord[]): number | null {
  const { eligible, times } = tally(records);
  return eligible > 0 ? times.length / eligible : null;
}

export function p95(records: readonly RequestRecord[]): number | null {
  const { times } = tally(records);
  if (times.length === 0) return null;
  // 类型化数组的 sort 默认按数值排；再倒过来，从头跳过最慢的那 5%
  const slowestFirst = Float64Array.from(times).sort().reverse();
  return slowestFirst[times.length - Math.ceil((times.length * 95) / 100)]!;
}

export interface JourneyCost {
  totalMicros: number;
  completedRuns: number;
  microsPerCompletion: number | null;
}

export function unitCost(records: readonly RequestRecord[], journey: Journey): JourneyCost {
  const runs = new Map<string, { micros: number; completed: boolean }>();
  let withoutRun = 0;
  for (const record of records) {
    if (record.journey !== journey) continue;
    if (record.runId === null) {
      withoutRun += record.costMicros;
      continue;
    }
    const run = runs.get(record.runId) ?? { micros: 0, completed: false };
    run.micros += record.costMicros;
    run.completed ||= record.outcome === 'completed';
    runs.set(record.runId, run);
  }
  let totalMicros = withoutRun;
  let completedRuns = 0;
  for (const run of runs.values()) {
    totalMicros += run.micros;
    if (run.completed) completedRuns += 1;
  }
  const microsPerCompletion = completedRuns > 0 ? totalMicros / completedRuns : null;
  return { totalMicros, completedRuns, microsPerCompletion };
}
