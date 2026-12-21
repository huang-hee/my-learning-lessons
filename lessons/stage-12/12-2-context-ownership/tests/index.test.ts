import { join } from 'node:path';
import { test, expect } from 'vitest';
import type * as Module from '../solution/src/index.ts';
const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const learner = (await import(join(target, 'src', 'index.ts'))) as typeof Module;
test('列出六个有边界的上下文', () => {
  expect(learner.buildContextMap().map((item) => item.id)).toEqual([
    'edge',
    'bff',
    'knowledge',
    'task',
    'enterprise',
    'desktop',
  ]);
});
test('每个上下文只有一个主要语言所有者', () => {
  const owners: Record<string, string> = {
    edge: 'Rust',
    bff: 'Node',
    knowledge: 'Python',
    task: 'Go',
    enterprise: 'Java',
    desktop: 'Rust',
  };
  for (const { id, owner } of learner.buildContextMap()) {
    expect(owner, `${id} 的主要语言所有者不符合归属表。`).toBe(owners[id]);
  }
});
test('BFF 拥有运行和审计事实', () => {
  const bff = learner.buildContextMap().find((item) => item.id === 'bff')!;
  expect(bff.writes).toEqual(expect.arrayContaining(['run', 'event', 'approval', 'audit']));
});
test('知识、任务、企业和桌面服务不写 BFF 的业务表', () => {
  const bffTables = new Set(learner.buildContextMap().find((item) => item.id === 'bff')!.writes);
  expect(
    learner
      .buildContextMap()
      .filter((item) => item.id !== 'bff')
      .every((item) => item.writes.every((table) => !bffTables.has(table))),
  ).toBe(true);
});
test('内部服务沿 Edge 到 BFF 的方向依赖', () => {
  const dependencies = Object.fromEntries(
    learner.buildContextMap().map((item) => [item.id, item.dependsOn]),
  );
  expect(dependencies, '接入前置关系不完整或出现多余的边，检查各行的 dependsOn。').toEqual({
    edge: [],
    bff: ['edge'],
    knowledge: ['bff'],
    task: ['bff'],
    enterprise: ['bff'],
    desktop: ['bff'],
  });
});
