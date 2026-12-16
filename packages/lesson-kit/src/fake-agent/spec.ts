import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';

/**
 * 用 projects/agent-core/spec 里的 JSON Schema 校验假服务发出的任务、事件、消息和错误响应：
 * 测试脚本写错了（字段名、类型、错误码）立刻报出来，假服务不会和真实服务走样。
 */
// 不写成 new URL('…', import.meta.url)：判题在 jsdom 环境里运行时，Vite 会把这种写法当成静态资源地址，
// 改写成 http://localhost 开头的地址
const SCHEMA_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../projects/agent-core/spec/schemas',
);

// 与契约测试相同的设置：规格里用 if/then 按类型分支，关掉 ajv 对条件子模式的额外要求
const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false });
ajv.addFormat('date-time', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/);
const documents = new Map<string, Record<string, unknown>>();
for (const file of readdirSync(SCHEMA_DIR).filter((name) => name.endsWith('.schema.json'))) {
  const schema = JSON.parse(readFileSync(join(SCHEMA_DIR, file), 'utf8')) as Record<
    string,
    unknown
  >;
  documents.set(file, schema);
  ajv.addSchema(schema);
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
};

/** 不符合规格时抛错，指出哪个字段不对；这是测试脚本的问题，不是学习者代码的问题 */
export function assertSpec(validate: ValidateFunction, value: unknown, what: string): void {
  if (validate(value)) return;
  const reasons = (validate.errors ?? []).map(describeError).join('；');
  throw new Error(`假 Agent 服务：${what}不符合规格（${reasons}）：${JSON.stringify(value)}`);
}

function describeError(error: ErrorObject): string {
  return `${error.instancePath || '(根)'} ${error.message ?? ''}`.trim();
}

interface ArgumentsSchema {
  properties?: Record<string, unknown>;
  required?: string[];
}

/**
 * 按 tools.schema.json 里 <工具名>_arguments 检查确认时提交的参数，返回出错的字段。
 * 列法与 Node 参考实现一致：先列 Schema 里没有的字段（按提交的顺序），再按 Schema 里的顺序列不合法或缺少的字段。
 * 不认识的工具返回 undefined，不校验。
 */
export function toolArgumentProblems(
  tool: string,
  args: Record<string, unknown>,
): string[] | undefined {
  const defs = (documents.get('tools.schema.json')?.['$defs'] ?? {}) as Record<
    string,
    ArgumentsSchema
  >;
  const schema = defs[`${tool}_arguments`];
  if (schema === undefined) return undefined;
  const properties = Object.keys(schema.properties ?? {});
  const required = new Set(schema.required ?? []);
  const problems = Object.keys(args).filter((key) => !properties.includes(key));
  for (const property of properties) {
    const value = args[property];
    if (value === undefined) {
      if (required.has(property)) problems.push(property);
      continue;
    }
    const validate = validator(`tools.schema.json#/$defs/${tool}_arguments/properties/${property}`);
    if (!validate(value)) problems.push(property);
  }
  return problems;
}
