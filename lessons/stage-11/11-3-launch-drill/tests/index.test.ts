import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import type * as Module from '../solution/src/rehearsal.ts';

const target =
  process.env.LESSON_TARGET ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { audit, complete, injectFailure, recordMetric, recordPublish, rollback, startRehearsal } =
  (await import(join(target, 'src', 'rehearsal.ts'))) as typeof Module;

function published() {
  return recordPublish(
    startRehearsal({ id: 'run-1', owner: 'alice', version: 'v2' }),
    'release --version v2',
    '2026-01-01T09:00:00Z',
  );
}
function monitored() {
  return recordMetric(published(), 'error_rate', 0.01, '2026-01-01T09:01:00Z');
}
function failed() {
  return injectFailure(monitored(), 'api', 'latency above threshold', '2026-01-01T09:02:00Z');
}
function rolledBack() {
  return rollback(failed(), 'v1', '2026-01-01T09:03:00Z');
}

test('第 1 步：创建演练记录并保存发布证据', () => {
  const record = published();
  expect(record.phase).toBe('published');
  expect(record.version).toBe('v2');
  expect(record.evidence[0]).toMatchObject({ kind: 'publish', detail: 'release --version v2' });
});

test('第 1 步：记录监控指标并进入观察阶段', () => {
  const record = monitored();
  expect(record.phase).toBe('monitored');
  expect(record.metrics.error_rate).toBe(0.01);
  expect(record.evidence[1]?.kind).toBe('metric');
});

test('第 1 步：审计结果列出缺失的故障处理证据', () => {
  const result = audit(monitored());
  expect(result.ok).toBe(false);
  expect(result.missing).toEqual(['fault', 'rollback', 'complete']);
});

test('第 1 步：记录必须包含稳定的演练身份', () => {
  const record = startRehearsal({ id: 'run-1', owner: 'alice', version: 'v2' });
  expect(record).toMatchObject({ id: 'run-1', owner: 'alice', version: 'v2', phase: 'planned' });
});

test('第 2 步：注入故障并留下组件与原因', () => {
  const record = failed();
  expect(record.phase).toBe('degraded');
  expect(record.evidence[2]).toMatchObject({
    kind: 'fault',
    detail: 'api: latency above threshold',
  });
});

test('第 2 步：回滚只能使用明确的目标版本', () => {
  const record = rolledBack();
  expect(record.phase).toBe('rolled_back');
  expect(record.targetVersion).toBe('v1');
  expect(record.evidence[3]).toMatchObject({ kind: 'rollback', detail: 'target=v1' });
});

test('第 3 步：回滚后才能完成演练并记录完成证据', () => {
  const record = complete(rolledBack(), '2026-01-01T09:04:00Z');
  expect(record.phase).toBe('completed');
  expect(audit(record).ok).toBe(true);
  expect(record.evidence[4]?.kind).toBe('complete');
});

test('第 3 步：未注入故障时不能直接回滚或完成', () => {
  expect(() => rollback(monitored(), 'v1', '2026-01-01T09:03:00Z')).toThrow('rollback requires');
  expect(() => complete(monitored(), '2026-01-01T09:04:00Z')).toThrow('complete requires');
});
