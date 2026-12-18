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

export const validateDraft: (text: string) => string | null = () => {
  // 第一步，解析并校验用户刚编辑的参数。
  return null;
};
