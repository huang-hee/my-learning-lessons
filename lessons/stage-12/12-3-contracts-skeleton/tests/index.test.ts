import { join } from 'node:path';
import { test, expect } from 'vitest';
import type * as Module from '../solution/src/index.ts';
const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const learner = (await import(join(target, 'src', 'index.ts'))) as typeof Module;
test('按租户和幂等键生成任务键', () => {
  expect(
    learner.createRunKey({ tenantId: 'acme', idempotencyKey: 'same-1', prompt: '查订单' }),
  ).toBe('acme:same-1');
});
test('事件版本固定为 1', () => {
  expect(learner.makeEvent('run-1', 'req-1', 'run.started', 1, { prompt: '查订单' }).version).toBe(
    1,
  );
});
test('事件包含连续序号和关联 ID', () => {
  const event = learner.makeEvent('run-1', 'req-1', 'run.progress', 2, { percent: 50 });
  expect(event.seq).toBe(2);
  expect(event.runId).toBe('run-1');
  expect(event.requestId).toBe('req-1');
});
test('拒绝从 0 开始的事件序号', () => {
  expect(() => learner.makeEvent('run-1', 'req-1', 'run.started', 0, {})).toThrow(
    '事件序号必须从 1 开始',
  );
});
test('错误信封包含是否可重试的明确字段', () => {
  expect(learner.makeError('upstream_unavailable', '上游暂时不可用', 'req-1', true)).toEqual({
    error: 'upstream_unavailable',
    message: '上游暂时不可用',
    requestId: 'req-1',
    retryable: true,
  });
});
