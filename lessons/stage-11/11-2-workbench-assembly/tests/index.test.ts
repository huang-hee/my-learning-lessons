import { join } from 'node:path';
import { test, expect, beforeEach } from 'vitest';
import { calls, deps } from '../solution/src/fixtures.ts';
import type * as Module from '../solution/src/index.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const learner = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

beforeEach(() => calls.splice(0));

function request(flow: 'chat' | 'knowledge' | 'enterprise', input: string) {
  return { requestId: `req-${flow}`, userId: 'alice', flow, input } as const;
}

test('聊天流程调用 Agent 核心并返回结果', () => {
  const result = learner.executeFlow(request('chat', '总结任务'), deps);
  expect(result.status).toBe('completed');
  expect(result.output).toBe('agent:总结任务');
  expect(calls).toEqual(['gateway:req-chat']);
});

test('聊天流程保留统一 requestId 追踪链', () => {
  const result = learner.executeFlow(request('chat', '你好'), deps);
  expect(result.trace.map((item) => item.requestId)).toEqual(['req-chat', 'req-chat']);
  expect(result.trace.map((item) => item.component)).toEqual(['gateway', 'agent']);
});

test('聊天流程包含 Agent runId', () => {
  const result = learner.executeFlow(request('chat', '列出待办'), deps);
  expect(result.trace[1]?.action).toBe('run:run-req-chat');
});

test('知识库流程返回带标题的引用', () => {
  const result = learner.executeFlow(request('knowledge', '查询报销标准'), deps);
  expect(result).toMatchObject({
    status: 'completed',
    output: 'expense-policy v2: 住宿每晚最高报销 650 元。',
  });
  expect(result.trace.at(-1)?.action).toBe('citation:expense-policy v2');
});

test('知识库没有证据时返回结构化失败', () => {
  const result = learner.executeFlow(request('knowledge', '查询不存在的制度'), deps);
  expect(result).toMatchObject({ status: 'failed', output: 'no_evidence' });
  expect(result.trace.at(-1)?.action).toBe('miss');
});

test('知识库流程不会绕过网关直接调用其他组件', () => {
  const result = learner.executeFlow(request('knowledge', '查询报销标准'), deps);
  expect(result.requestId).toBe('req-knowledge');
  expect(calls).toEqual(['knowledge:查询报销标准']);
});

test('企业流程创建审批并返回待审批状态', () => {
  const result = learner.executeFlow(request('enterprise', '申请采购审批'), deps);
  expect(result).toMatchObject({ status: 'needs_approval', output: 'approval-req-enterprise' });
  expect(result.trace.at(-2)?.component).toBe('enterprise');
});

test('企业流程发送 webhook 并记录桌面通知', () => {
  const result = learner.executeFlow(request('enterprise', '申请采购审批'), deps);
  expect(calls).toEqual([
    'approval:req-enterprise:申请采购审批',
    'webhook:req-enterprise:approval-req-enterprise',
  ]);
  expect(result.trace.map((item) => item.component)).toEqual(['gateway', 'enterprise', 'desktop']);
  expect(result.trace.every((item) => item.requestId === 'req-enterprise')).toBe(true);
});
