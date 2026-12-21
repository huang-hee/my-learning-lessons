import { join } from 'node:path';
import { test, expect } from 'vitest';
import type * as Module from '../solution/src/index.ts';
const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const learner = (await import(join(target, 'src', 'index.ts'))) as typeof Module;
test('定义产品名称和三类角色', () => {
  const brief = learner.buildProductBrief();
  expect(brief.name).toBe('企业智能运营工作台');
  expect(brief.actors).toEqual(['知识运营人员', '业务执行人员', '系统管理员']);
});
test('覆盖知识问答、受控执行和企业事件三条业务流', () => {
  expect(learner.buildProductBrief().journeys.map((item) => item.id)).toEqual([
    'knowledge-answer',
    'approved-task',
    'enterprise-webhook',
  ]);
});
test('为每条业务流写清触发条件和结果', () => {
  expect(learner.buildProductBrief().journeys.every((item) => item.trigger && item.outcome)).toBe(
    true,
  );
});
test('把需要人工确认的执行流标成 needs_approval', () => {
  expect(
    learner.buildProductBrief().journeys.find((item) => item.id === 'approved-task')?.status,
  ).toBe('needs_approval');
});
test('声明可检查的可用性和延迟目标', () => {
  expect(learner.buildProductBrief().slo).toEqual({ availability: 99.9, p95Ms: 800 });
});
