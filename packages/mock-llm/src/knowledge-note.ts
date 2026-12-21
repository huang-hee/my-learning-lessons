export const KNOWLEDGE_NOTE_SCENARIO = 'knowledge-note';
export const KNOWLEDGE_NOTE_MARKER = `[[scenario:${KNOWLEDGE_NOTE_SCENARIO}]]`;

const PLAN_PREFIX = `${KNOWLEDGE_NOTE_MARKER} `;
const MAX_AGENT_INPUT_LENGTH = 8000;
const MAX_DOCUMENT_BYTES = 32_000;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** 只从内部计划里提取已有工具的参数。引用对应的原文由知识服务核对。 */
export function parseKnowledgeNoteArguments(content: unknown): string | undefined {
  if (
    typeof content !== 'string' ||
    content.length > MAX_AGENT_INPUT_LENGTH ||
    !content.startsWith(PLAN_PREFIX)
  ) {
    return;
  }

  const token = content.slice(PLAN_PREFIX.length);
  if (token === '' || /[^A-Za-z0-9_-]/.test(token)) return;
  const bytes = Buffer.from(token, 'base64url');
  if (bytes.toString('base64url') !== token) return;

  let json: string;
  let plan: unknown;
  try {
    json = decoder.decode(bytes);
    plan = JSON.parse(json);
  } catch {
    return;
  }

  if (
    !hasFields(plan, ['answerId', 'question', 'tool', 'arguments', 'citations']) ||
    !isId(plan.answerId) ||
    !isText(plan.question, 300) ||
    plan.tool !== 'save_note' ||
    !hasFields(plan.arguments, ['title', 'content']) ||
    !isText(plan.arguments.title, 80) ||
    !isText(plan.arguments.content, 999) ||
    !Array.isArray(plan.citations) ||
    plan.citations.length === 0 ||
    !plan.citations.every(isCitation) ||
    // BFF 使用 JSON.stringify 生成载荷，往返比较能拒绝解析时被覆盖的重复键。
    JSON.stringify(plan) !== json
  ) {
    return;
  }

  return JSON.stringify({ title: plan.arguments.title, content: plan.arguments.content });
}

function isCitation(value: unknown): boolean {
  if (!hasFields(value, ['sourceId', 'title', 'version', 'chunkId', 'start', 'end', 'quote'])) {
    return false;
  }
  const { sourceId, title, version, chunkId, start, end, quote } = value;
  return (
    isId(sourceId) &&
    isText(title, 80) &&
    isIntegerAtLeast(version, 1) &&
    isId(chunkId) &&
    isIntegerAtLeast(start, 0) &&
    isIntegerAtLeast(end, start + 1) &&
    end <= MAX_DOCUMENT_BYTES &&
    typeof quote === 'string' &&
    quote.trim() !== '' &&
    quote.isWellFormed() &&
    Array.from(quote).length === end - start
  );
}

function hasFields(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field))
  );
}

function isId(value: unknown): boolean {
  return typeof value === 'string' && value.length <= 128 && /^[A-Za-z0-9_-]+$/.test(value);
}

function isText(value: unknown, max: number): boolean {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    value.isWellFormed() &&
    Array.from(value).length <= max
  );
}

function isIntegerAtLeast(value: unknown, min: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
}
