import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';

/** 规格目录：测试直接用规格里的 JSON Schema 校验被测服务的响应和事件，保证测的就是规格本身。 */
const SCHEMA_DIR = fileURLToPath(new URL('../../../spec/schemas/', import.meta.url));

// 规格里大量用 if/then 按类型分支，条件子模式里不重复写 type；关掉 ajv 对此的额外要求，其余严格检查保留
const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false });
// 规格用正则约束了时间格式，这里让 ajv 认识 format: date-time 并按同样的正则检查
ajv.addFormat('date-time', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/);
for (const file of readdirSync(SCHEMA_DIR).filter((name) => name.endsWith('.schema.json'))) {
  ajv.addSchema(JSON.parse(readFileSync(`${SCHEMA_DIR}${file}`, 'utf8')) as object);
}

function validator(id: string): ValidateFunction {
  const validate = ajv.getSchema(id);
  if (validate === undefined) throw new Error(`规格里没有 ${id}`);
  return validate;
}

export const schemas = {
  run: validator('run.schema.json'),
  event: validator('event.schema.json'),
  message: validator('message.schema.json'),
  errorResponse: validator('error-response.schema.json'),
  agentCoreJson: validator('agent-core-json.schema.json'),
};

/** 不符合规格时抛出带详细原因的错误，让失败信息直接指出哪个字段不对。 */
export function assertMatches(validate: ValidateFunction, value: unknown, what: string): void {
  if (validate(value)) return;
  const reasons = (validate.errors ?? []).map(describeError).join('；');
  throw new Error(`${what}不符合规格：${reasons}\n实际内容：${JSON.stringify(value)}`);
}

function describeError(error: ErrorObject): string {
  return `${error.instancePath || '(根)'} ${error.message ?? ''}`.trim();
}
