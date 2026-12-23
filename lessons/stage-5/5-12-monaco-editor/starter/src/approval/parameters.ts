import type { Problem } from '../ui/editor-types.ts';

export const policy = {
  kbId: 'travel',
  documentId: 'expense-policy',
  version: 2,
  limit: 650,
};

const example = {
  kbId: policy.kbId,
  documentId: policy.documentId,
  version: policy.version,
  nightlyLimitYuan: 600,
  nights: 2,
};

export function sample(nightlyLimitYuan: number): string {
  return JSON.stringify({ ...example, nightlyLimitYuan }, null, 2);
}

// #region schema
export const parameterSchema = {
  type: 'object',
  properties: {
    kbId: { const: policy.kbId, description: '知识库' },
    documentId: { const: policy.documentId, description: '制度文档' },
    version: { const: policy.version, description: '引用的制度版本' },
    nightlyLimitYuan: {
      type: 'integer',
      minimum: 1,
      maximum: policy.limit,
      description: '住宿每晚报销金额，单位元',
    },
    nights: { type: 'integer', minimum: 1, maximum: 30, description: '住宿晚数' },
  },
  required: ['kbId', 'documentId', 'version', 'nightlyLimitYuan', 'nights'],
  additionalProperties: false,
};
// #endregion schema

// #region check
export function checkParameters(text: string): Problem[] {
  void text;
  // 第一步：检查语法和取值，返回带中文说明的问题
  return [];
}
// #endregion check

type Fields = Record<string, unknown>;

export function parseFields(text: string): Fields | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Fields)
      : null;
  } catch {
    return null;
  }
}

export interface FieldChange {
  name: string;
  before: string;
  after: string;
}

// #region changes
export function changedFields(saved: string, draft: string): FieldChange[] | null {
  void saved;
  void draft;
  // 第一步：解析两份 JSON，逐个字段比较；有一份解析不了时返回 null
  return [];
}
// #endregion changes

/** 把一个字段改回已保存的值，其余草稿不动 */
export function restoreField(saved: string, draft: string, name: string): string {
  const before = parseFields(saved) ?? {};
  const after = { ...parseFields(draft) };
  if (name in before) after[name] = before[name];
  else delete after[name];
  return JSON.stringify(after, null, 2);
}
