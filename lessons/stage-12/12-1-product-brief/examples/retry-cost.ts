// 一次重试怎样让成本翻倍。node examples/retry-cost.ts
import { unitCost, type RequestRecord } from '../solution/src/index.ts';

const yuan = (micros: number) => `¥${(micros / 1_000_000).toFixed(3)}`;

// region retry
const base = { journey: 'knowledge-answer', costMicros: 45_000 } as const;
const records: RequestRecord[] = [
  // 模型已经答完，应答在路上超时：钱花了，用户没拿到
  {
    ...base,
    requestId: 'req-1',
    runId: 'run-1',
    attempt: 1,
    outcome: 'timeout',
    durationMs: 5000,
  },
  {
    ...base,
    requestId: 'req-2',
    runId: 'run-1',
    attempt: 2,
    outcome: 'completed',
    durationMs: 640,
  },
];

const completed = records.filter((record) => record.outcome === 'completed');
const cost = unitCost(records, 'knowledge-answer');
console.log(`只看做成的那一条：${yuan(completed[0]!.costMicros)}`);
console.log(`每条请求平均：${yuan(cost.totalMicros / records.length)}`);
console.log(`总支出 ÷ 做成的运行数：${yuan(cost.microsPerCompletion ?? 0)}`);
// endregion retry
