// 预期的拒绝放在哪里，可用性差多少。node examples/denominator.ts
import { availability, type Outcome, type RequestRecord } from '../solution/src/index.ts';

function requests(count: number, outcome: Outcome): RequestRecord[] {
  return Array.from({ length: count }, (_, index) => ({
    requestId: `${outcome}-${index}`,
    runId: null,
    journey: 'knowledge-answer',
    attempt: 1,
    outcome,
    durationMs: 200,
    costMicros: 0,
  }));
}

const percent = (ratio: number) => `${(ratio * 100).toFixed(2)}%`;

// region three-ways
// 上午 9 点，一批人的登录刚好过期：1000 次请求里有 120 次 401，另外有 1 次超时
const records = [
  ...requests(879, 'completed'),
  ...requests(120, 'auth_denied'),
  ...requests(1, 'timeout'),
];
const completed = 879;
const denied = 120;

console.log(`401 算失败，留在分母里：${percent(completed / records.length)}`);
console.log(`401 算成功，「服务有正常应答」：${percent((completed + denied) / records.length)}`);
console.log(`401 不进分母：${percent(availability(records) ?? 0)}`);
// endregion three-ways
