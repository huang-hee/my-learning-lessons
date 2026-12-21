export const TASK_TICKET_SCENARIO = 'task-ticket';
export const TASK_TICKET_MARKER = `[[scenario:${TASK_TICKET_SCENARIO}]]`;
const PLAN_PREFIX = `${TASK_TICKET_MARKER} `;
const SCENARIOS = ['normal', 'timeout_once', 'always_fail', 'slow'] as const;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** 工单场景只接受 BFF 发来的内部计划，模型将原参数交还给工具。 */
export function parseTaskTicketArguments(content: unknown): string | undefined {
  if (typeof content !== 'string' || content.length > 8000 || !content.startsWith(PLAN_PREFIX)) {
    return;
  }

  const encoded = content.slice(PLAN_PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return;
  const bytes = Buffer.from(encoded, 'base64url');
  if (bytes.toString('base64url') !== encoded) return;

  try {
    const json = decoder.decode(bytes);
    const plan: unknown = JSON.parse(json);
    if (typeof plan !== 'object' || plan === null || Array.isArray(plan)) return;
    const { title, description, scenario } = plan as Record<string, unknown>;
    if (
      Object.keys(plan).length === 3 &&
      isTrimmedText(title, 80) &&
      isTrimmedText(description, 500) &&
      SCENARIOS.some((value) => value === scenario) &&
      JSON.stringify(plan) === json
    ) {
      return json;
    }
  } catch {
    return;
  }
}

function isTrimmedText(value: unknown, max: number): boolean {
  return (
    typeof value === 'string' &&
    value.isWellFormed() &&
    value === value.trim() &&
    value !== '' &&
    Array.from(value).length <= max
  );
}
