import { Ajv } from 'ajv';

export const policy = {
  kbId: 'travel',
  documentId: 'expense-policy',
  version: 2,
  limit: 650,
};

export const savedExample = {
  kbId: policy.kbId,
  documentId: policy.documentId,
  version: policy.version,
  nightlyLimitYuan: 600,
  nights: 2,
};

export function sample(nightlyLimitYuan: number): string {
  return JSON.stringify({ ...savedExample, nightlyLimitYuan }, null, 2);
}

// #region schema
export const parameterSchema = {
  type: 'object',
  properties: {
    kbId: { const: policy.kbId },
    documentId: { const: policy.documentId },
    version: { const: policy.version },
    nightlyLimitYuan: { type: 'integer', minimum: 1, maximum: policy.limit },
    nights: { type: 'integer', minimum: 1, maximum: 30 },
  },
  required: ['kbId', 'documentId', 'version', 'nightlyLimitYuan', 'nights'],
  additionalProperties: false,
};
// #endregion schema

// #region validate
const matchesSchema = new Ajv().compile(parameterSchema);

export function validateDraft(text: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return 'JSON 格式有误，请检查引号、逗号和括号。';
  }

  if (matchesSchema(value)) return null;

  const issue = matchesSchema.errors?.[0];
  if (issue?.instancePath === '/nightlyLimitYuan') {
    return `每晚金额须为 1～${policy.limit} 元的整数。`;
  }
  return '参数结构有误，请核对字段、版本和晚数。';
}
// #endregion validate
