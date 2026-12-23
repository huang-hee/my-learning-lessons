import { characterCount } from '../text.ts';
import { unknownFields, type Tool } from './types.ts';

export const TASK_TICKET_MARKER = '[[scenario:task-ticket]]';
const PLAN_PREFIX = `${TASK_TICKET_MARKER} `;
const FIELDS = ['title', 'description', 'scenario'] as const;
const SCENARIOS = ['normal', 'timeout_once', 'always_fail', 'slow'] as const;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export const requestTicket: Tool = {
  name: 'request_ticket',
  description: '申请提交复核工单。人工批准后仅确认授权，由任务服务提交工单。',
  parameters: {
    type: 'object',
    required: [...FIELDS],
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 80 },
      description: { type: 'string', minLength: 1, maxLength: 500 },
      scenario: { type: 'string', enum: [...SCENARIOS] },
    },
    additionalProperties: false,
  },
  needsApproval: true,

  validate(args) {
    const invalid = unknownFields(args, FIELDS);
    if (!isTrimmedText(args.title, 80)) invalid.push('title');
    if (!isTrimmedText(args.description, 500)) invalid.push('description');
    if (!SCENARIOS.some((scenario) => scenario === args.scenario)) invalid.push('scenario');
    return invalid;
  },

  execute(_args, { signal }) {
    signal.throwIfAborted();
    return { result: { approved: true } };
  },
};

export function taskTicketPlanOf(input: string): Record<string, unknown> | undefined {
  if (!input.startsWith(PLAN_PREFIX)) return;
  const encoded = input.slice(PLAN_PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return;
  const bytes = Buffer.from(encoded, 'base64url');
  if (bytes.toString('base64url') !== encoded) return;

  try {
    const json = decoder.decode(bytes);
    const plan: unknown = JSON.parse(json);
    if (
      isRecord(plan) &&
      JSON.stringify(plan) === json &&
      requestTicket.validate(plan).length === 0
    ) {
      return plan;
    }
  } catch {
    return;
  }
}

export function matchesTicketPlan(raw: string, plan: Record<string, unknown>): boolean {
  try {
    const args: unknown = JSON.parse(raw);
    return (
      isRecord(args) &&
      requestTicket.validate(args).length === 0 &&
      FIELDS.every((field) => args[field] === plan[field])
    );
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTrimmedText(value: unknown, max: number): boolean {
  return (
    typeof value === 'string' &&
    value.isWellFormed() &&
    value === value.trim() &&
    value !== '' &&
    characterCount(value) <= max
  );
}
