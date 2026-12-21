import type { Stage12KnowledgeCitation, Stage12KnowledgePlan } from '@mll/contracts';
import { invalid } from './errors.ts';
import { hasFields, isId, isText } from './request.ts';

export const KNOWLEDGE_MARKER = '[[scenario:knowledge-note]]';
export const MAX_RUN_INPUT = 8000;
export const MAX_DOCUMENT_BYTES = 32000;

const prefix = `${KNOWLEDGE_MARKER} `;

export function isCount(value: unknown, minimum = 1): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

export function isKnowledgeText(value: unknown, maxLength: number): value is string {
  return isText(value, maxLength) && value.isWellFormed();
}

export function isCitations(value: unknown): value is Stage12KnowledgeCitation[] {
  return Array.isArray(value) && value.length > 0 && value.every(isCitation);
}

function isCitation(value: unknown): value is Stage12KnowledgeCitation {
  if (!hasFields(value, 'sourceId', 'title', 'version', 'chunkId', 'start', 'end', 'quote')) {
    return false;
  }
  const { sourceId, title, version, chunkId, start, end, quote } = value;
  return (
    isId(sourceId) &&
    isKnowledgeText(title, 80) &&
    isCount(version) &&
    isId(chunkId) &&
    isCount(start, 0) &&
    isCount(end) &&
    start < end &&
    end <= MAX_DOCUMENT_BYTES &&
    isKnowledgeText(quote, MAX_DOCUMENT_BYTES) &&
    Array.from(quote).length === end - start
  );
}

export function isPlan(value: unknown): value is Stage12KnowledgePlan {
  return (
    hasFields(value, 'answerId', 'question', 'tool', 'arguments', 'citations') &&
    isId(value.answerId) &&
    isKnowledgeText(value.question, 300) &&
    value.tool === 'save_note' &&
    hasFields(value.arguments, 'title', 'content') &&
    isKnowledgeText(value.arguments.title, 80) &&
    isKnowledgeText(value.arguments.content, 999) &&
    isCitations(value.citations)
  );
}

export function encodePlan(plan: Stage12KnowledgePlan): string {
  const input = prefix + Buffer.from(JSON.stringify(plan), 'utf8').toString('base64url');
  if (input.length > MAX_RUN_INPUT) throw invalid('knowledge');
  return input;
}

export function decodeStoredPlan(input: string): Stage12KnowledgePlan {
  const encoded = input.slice(prefix.length);
  const data = Buffer.from(encoded, 'base64url');
  if (
    !input.startsWith(prefix) ||
    input.length > MAX_RUN_INPUT ||
    data.toString('base64url') !== encoded
  ) {
    throw new Error('运行记录中的知识计划编码无效');
  }
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  if (!isPlan(value)) throw new Error('运行记录中的知识计划无效');
  return value;
}
