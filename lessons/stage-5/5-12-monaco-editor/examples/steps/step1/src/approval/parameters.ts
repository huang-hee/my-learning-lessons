import { Ajv, type ErrorObject } from 'ajv';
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
const matchesSchema = new Ajv({ allErrors: true }).compile(parameterSchema);

const rules: Record<string, string> = {
  '/nightlyLimitYuan': `每晚金额须为 1～${policy.limit} 元的整数`,
  '/nights': '晚数须为 1～30 的整数',
  '/version': `引用版本须为 ${policy.version}`,
};

function describe({ keyword, instancePath, params }: ErrorObject): Problem {
  if (keyword === 'required')
    return { pointer: instancePath, message: `缺少字段 ${String(params['missingProperty'])}` };
  if (keyword === 'additionalProperties') {
    const extra = String(params['additionalProperty']);
    return { pointer: `${instancePath}/${extra}`, message: `没有 ${extra} 这个字段` };
  }
  return { pointer: instancePath, message: rules[instancePath] ?? '取值不符合要求' };
}

export function checkParameters(text: string): Problem[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [{ message: 'JSON 格式有误，请检查引号、逗号和括号' }];
  }
  if (matchesSchema(value)) return [];
  return (matchesSchema.errors ?? []).map(describe);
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
  const before = parseFields(saved);
  const after = parseFields(draft);
  if (!before || !after) return null;
  const show = (value: unknown) => (value === undefined ? '（没有）' : JSON.stringify(value));
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .map((name) => ({ name, before: show(before[name]), after: show(after[name]) }))
    .filter((change) => change.before !== change.after);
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
