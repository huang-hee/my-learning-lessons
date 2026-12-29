import { join } from 'node:path';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type * as Module from '../solution/src/index.ts';
import type { Journey, Outcome, RequestRecord } from '../solution/src/index.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const learner = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

// region 造数据
let nextId = 0;

/** 造一条请求记录，没写的字段用不影响这条要求的值；冻结起来，改动它会当场抛错 */
function record(change: Partial<RequestRecord>): RequestRecord {
  nextId += 1;
  return Object.freeze({
    requestId: `req-${nextId}`,
    runId: `run-${nextId}`,
    journey: 'knowledge-answer',
    attempt: 1,
    outcome: 'completed',
    durationMs: 200,
    costMicros: 0,
    ...change,
  });
}

function many(count: number, change: Partial<RequestRecord>): RequestRecord[] {
  return Array.from({ length: count }, () => record(change));
}

/** 数组也冻结：在原数组上排序会抛错 */
function frozen(...groups: RequestRecord[][]): readonly RequestRecord[] {
  return Object.freeze(groups.flat());
}

/** 每个耗时一条正确应答 */
function timed(times: readonly number[], outcome: Outcome = 'completed'): RequestRecord[] {
  return times.map((durationMs) => record({ outcome, durationMs }));
}
// endregion 造数据

/** 浮点数差在十亿分之一以内算相等：先乘 100 还是先除，末位可能不同 */
function same(actual: unknown, expected: unknown): boolean {
  if (typeof actual === 'number' && typeof expected === 'number') {
    return Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected));
  }
  return isDeepStrictEqual(actual, expected);
}

function check(what: string, expected: unknown, run: () => unknown, why = ''): void {
  const wanted = `${inspect(expected)}${why === '' ? '' : `（${why}）`}`;
  let actual: unknown;
  try {
    actual = run();
  } catch (error) {
    const changed = error instanceof TypeError && /read only|not extensible/.test(error.message);
    const got = changed
      ? '函数改动了传入的记录，比如在原数组上排序。先复制一份再改'
      : `抛出异常 ${error instanceof Error ? error.message : String(error)}`;
    throw new Error(`${what}\n期望：${wanted}\n实际：${got}`, { cause: error });
  }
  if (!same(actual, expected)) {
    throw new Error(`${what}\n期望：${wanted}\n实际：${inspect(actual)}`);
  }
}

test('可用性不统计无效输入和预期的鉴权拒绝', () => {
  for (const outcome of ['invalid_input', 'auth_denied'] as const) {
    const records = frozen(
      many(8, { outcome: 'completed' }),
      many(2, { outcome: 'timeout' }),
      many(10, { outcome }),
    );
    check(
      `8 次做成、2 次超时，另有 10 次 ${outcome}，算可用性。`,
      0.8,
      () => learner.availability(records),
      '8 ÷ 10',
    );
  }
});

test('可用性把等待审批算作正确应答', () => {
  const records = frozen(
    many(6, { journey: 'approved-task', outcome: 'waiting_approval' }),
    many(3, { journey: 'approved-task', outcome: 'completed' }),
    many(1, { journey: 'approved-task', outcome: 'server_error' }),
  );
  check(
    '6 次停在等待审批、3 次做成、1 次服务错误，算可用性。',
    0.9,
    () => learner.availability(records),
    '9 ÷ 10',
  );
});

test('可用性把超时和服务错误留在分母里', () => {
  for (const outcome of ['timeout', 'server_error'] as const) {
    const records = frozen(many(9_989, { outcome: 'completed' }), many(11, { outcome }));
    check(
      `10,000 次合格请求里有 11 次 ${outcome}，算可用性。`,
      0.9989,
      () => learner.availability(records),
      '9,989 ÷ 10,000',
    );
  }
  check('5 次请求全部超时，算可用性。', 0, () =>
    learner.availability(frozen(many(5, { outcome: 'timeout' }))),
  );
});

test('没有合格请求时，可用性返回 null', () => {
  check('一条记录都没有，算可用性。', null, () => learner.availability(frozen()));
  check('7 条记录全部是预期的拒绝，算可用性。', null, () =>
    learner.availability(
      frozen(many(4, { outcome: 'auth_denied' }), many(3, { outcome: 'invalid_input' })),
    ),
  );
});

test('P95 取正确应答里从快到慢第 ceil(n × 0.95) 个的耗时', () => {
  const upTo = (count: number) => Array.from({ length: count }, (_, i) => (i + 1) * 100);
  // 打乱顺序：把后一半挪到前面
  const shuffled = (times: number[]) => [
    ...times.slice(Math.floor(times.length / 2)),
    ...times.slice(0, Math.floor(times.length / 2)),
  ];
  // 逐个条数都试：四舍五入、从 0 数起再取整的写法，只在一部分条数上取错名次
  for (let count = 1; count <= 60; count += 1) {
    const rank = Math.ceil((count * 95) / 100);
    check(
      `${count} 次正确应答，最快的 100 ms，往后每个多 100 ms，记录的先后是乱的，算 P95。`,
      rank * 100,
      () => learner.p95(frozen(timed(shuffled(upTo(count))))),
      `第 ${rank} 个`,
    );
  }
  check(
    '10 次做成是 10、20……100 ms，10 次等待审批是 110、120……200 ms，算 P95。',
    190,
    () =>
      learner.p95(
        frozen(
          timed([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]),
          timed([110, 120, 130, 140, 150, 160, 170, 180, 190, 200], 'waiting_approval'),
        ),
      ),
    '20 个里的第 19 个',
  );
  check(
    '20 次正确应答是 100、200……2000 ms，另有 5 次等满 5000 ms 的超时和 5 次 10 ms 的拒绝，算 P95。',
    1900,
    () =>
      learner.p95(
        frozen(
          many(5, { outcome: 'timeout', durationMs: 5_000 }),
          timed(upTo(20)),
          many(5, { outcome: 'auth_denied', durationMs: 10 }),
        ),
      ),
    '只看正确应答',
  );
});

test('没有正确应答时，P95 返回 null', () => {
  check('一条记录都没有，算 P95。', null, () => learner.p95(frozen()));
  check('3 次超时、2 次鉴权拒绝，没有一次正确应答，算 P95。', null, () =>
    learner.p95(
      frozen(
        many(3, { outcome: 'timeout', durationMs: 5_000 }),
        many(2, { outcome: 'auth_denied', durationMs: 12 }),
      ),
    ),
  );
});

test('旅程的总支出包含失败、重试和没有运行编号的请求', () => {
  const journey: Journey = 'knowledge-answer';
  const records = frozen([
    record({ journey, runId: 'run-a', outcome: 'timeout', costMicros: 45_000 }),
    record({ journey, runId: 'run-a', attempt: 2, outcome: 'completed', costMicros: 45_000 }),
    record({ journey, runId: 'run-b', outcome: 'server_error', costMicros: 30_000 }),
    record({ journey, runId: 'run-c', outcome: 'completed', costMicros: 40_000 }),
    record({ journey, runId: null, outcome: 'invalid_input', costMicros: 2_000 }),
    record({ journey: 'approved-task', runId: 'run-d', outcome: 'completed', costMicros: 90_000 }),
  ]);
  const cost = (key: keyof Module.JourneyCost) => () => learner.unitCost(records, journey)[key];
  check(
    '知识问答：run-a 超时一次再做成，run-b 失败，run-c 做成，还有一条被拒绝的输入花了审核费。看总支出。',
    162_000,
    cost('totalMicros'),
    '45,000 + 45,000 + 30,000 + 40,000 + 2,000 微元，不含受控执行的 90,000',
  );
  check(
    '同一组记录，看平均做成一次花多少。',
    81_000,
    cost('microsPerCompletion'),
    '162,000 ÷ 2 次',
  );
});

test('同一个运行应答几次都只算做成一次', () => {
  const journey: Journey = 'approved-task';
  const records = frozen([
    record({ journey, runId: 'run-a', outcome: 'waiting_approval', costMicros: 60_000 }),
    record({ journey, runId: 'run-a', outcome: 'completed', costMicros: 20_000 }),
    record({ journey, runId: 'run-a', outcome: 'completed', costMicros: 0 }),
    record({ journey, runId: 'run-b', outcome: 'completed', costMicros: 70_000 }),
    record({ journey, runId: 'run-c', outcome: 'waiting_approval', costMicros: 30_000 }),
  ]);
  check(
    'run-a 等到审批后做成，又被重复查询应答了一次；run-b 做成；run-c 还在等审批。看受控执行的成本。',
    { totalMicros: 180_000, completedRuns: 2, microsPerCompletion: 90_000 },
    () => learner.unitCost(records, journey),
  );
});

test('一次都没做成时，平均成本是 null，总支出照实给出', () => {
  const journey: Journey = 'enterprise-webhook';
  check(
    '2 次服务错误各花了 9,000 微元，一次都没做成。',
    { totalMicros: 18_000, completedRuns: 0, microsPerCompletion: null },
    () =>
      learner.unitCost(
        frozen(many(2, { journey, outcome: 'server_error', costMicros: 9_000 })),
        journey,
      ),
  );
  check('一条记录都没有。', { totalMicros: 0, completedRuns: 0, microsPerCompletion: null }, () =>
    learner.unitCost(frozen(), journey),
  );
});
