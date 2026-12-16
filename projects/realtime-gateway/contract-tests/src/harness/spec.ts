// 用规格里的 JSON Schema 校验网关的响应和消息：测的就是规格本身。
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';

const SCHEMA_DIR = fileURLToPath(new URL('../../../spec/schemas/', import.meta.url));

const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
  strictTypes: false,
  strictRequired: false,
  discriminator: true,
});
for (const file of readdirSync(SCHEMA_DIR).filter((name) => name.endsWith('.schema.json'))) {
  ajv.addSchema(JSON.parse(readFileSync(`${SCHEMA_DIR}${file}`, 'utf8')) as object);
}

function validator(id: string): ValidateFunction {
  const validate = ajv.getSchema(id);
  if (validate === undefined) throw new Error(`规格里没有 ${id}`);
  return validate;
}

export const schemas = {
  serverMessage: validator('server-message.schema.json'),
  ticket: validator('ticket-response.schema.json'),
  errorResponse: validator('error-response.schema.json'),
  gatewayJson: validator('realtime-gateway-json.schema.json'),
};

/** 不符合规格时返回原因，符合时返回 null */
export function violation(validate: ValidateFunction, value: unknown): string | null {
  if (validate(value)) return null;
  return (validate.errors ?? []).map(describeError).join('；');
}

function describeError(error: ErrorObject): string {
  return `${error.instancePath || '(根)'} ${error.message ?? ''}`.trim();
}
