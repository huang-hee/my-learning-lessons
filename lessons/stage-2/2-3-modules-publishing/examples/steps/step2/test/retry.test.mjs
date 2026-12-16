// 包自己的测试，测的是构建产物：先 npm run build，再 npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getStats, retry, RetryError } from '../dist/index.js';

const noWait = { backoff: () => 0 };

test('失败后重试，成功就返回结果', async () => {
  const value = await retry(async (attempt) => {
    if (attempt < 3) throw new Error(`第 ${attempt} 次失败`);
    return attempt;
  }, noWait);
  assert.equal(value, 3);
});

test('重试用完仍然失败，抛出 RetryError，带上最后一次的错误', async () => {
  const last = new Error('一直失败');
  await assert.rejects(
    retry(async () => Promise.reject(last), { ...noWait, retries: 2 }),
    (error) => error instanceof RetryError && error.attempts === 3 && error.cause === last,
  );
});

test('统计记下调用、重试和失败的次数', () => {
  assert.deepEqual(getStats(), { calls: 2, retries: 4, failures: 1 });
});
