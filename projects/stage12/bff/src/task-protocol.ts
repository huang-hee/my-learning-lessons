import type {
  Stage12TaskPlan,
  Stage12TaskScenario,
  Stage12TaskSummary,
  Stage12Task,
} from '@mll/contracts';
import { randomBytes } from 'node:crypto';
import { BffError, invalid } from './errors.ts';
import { hasFields, isText } from './request.ts';

export const TASK_MARKER = '[[scenario:task-ticket]]';

export function conflict(message: string): BffError {
  return new BffError(409, 'invalid_request', message);
}

export function taskUnavailable(): BffError {
  return new BffError(503, 'upstream_unavailable', '工单执行服务暂不可用', true);
}

export function taskTraceId(traceparent: string | undefined): string {
  const match = /^([a-f0-9]{2})-([a-f0-9]{32})-([a-f0-9]{16})-[a-f0-9]{2}(-[^\s]+)?$/.exec(
    traceparent ?? '',
  );
  if (
    match?.[2] &&
    match[1] !== 'ff' &&
    (match[1] !== '00' || match[4] === undefined) &&
    /[1-9a-f]/.test(match[2]) &&
    /[1-9a-f]/.test(match[3] ?? '')
  ) {
    return match[2];
  }
  return randomBytes(16).toString('hex');
}

export function isTaskScenario(value: unknown): value is Stage12TaskScenario {
  return (
    value === 'normal' || value === 'timeout_once' || value === 'always_fail' || value === 'slow'
  );
}

export function taskText(value: unknown, field: string, limit: number): string {
  const text = typeof value === 'string' ? value.trim() : value;
  if (!isText(text, limit) || !text.isWellFormed()) throw invalid(field);
  return text;
}

export function serializePlan(plan: Stage12TaskPlan): string {
  const { title, description, scenario } = plan;
  return [
    TASK_MARKER,
    Buffer.from(JSON.stringify({ title, description, scenario })).toString('base64url'),
  ].join(' ');
}

export function matchesPlan(value: unknown, plan: Stage12TaskPlan): boolean {
  return (
    hasFields(value, 'title', 'description', 'scenario') &&
    value.title === plan.title &&
    value.description === plan.description &&
    value.scenario === plan.scenario
  );
}

export function summarizeTask({
  runId,
  workspaceId,
  title,
  scenario,
  status,
  createdAt,
  updatedAt,
  jobId,
  ticketId,
}: Stage12Task): Stage12TaskSummary {
  return { runId, workspaceId, title, scenario, status, createdAt, updatedAt, jobId, ticketId };
}
