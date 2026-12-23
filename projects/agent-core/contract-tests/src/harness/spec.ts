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
  note: validator('note.schema.json'),
  errorResponse: validator('error-response.schema.json'),
  agentCoreJson: validator('agent-core-json.schema.json'),
};

/** 规格里某个内置工具的参数 Schema，用来核对请求模型时的工具定义。 */
export function toolArgumentsSchema(tool: string): unknown {
  const text = readFileSync(`${SCHEMA_DIR}tools.schema.json`, 'utf8');
  const { $defs } = JSON.parse(text) as { $defs: Record<string, unknown> };
  return $defs[`${tool}_arguments`];
}

/** 不符合规格时抛出带详细原因的错误，让失败信息直接指出哪个字段不对。 */
export function assertMatches(validate: ValidateFunction, value: unknown, what: string): void {
  if (validate(value)) return;
  const reasons = closestBranch(validate.errors ?? []).map(describeError);
  throw new Error(
    `${what}不符合规格：${[...new Set(reasons)].join('；')}\n实际内容：${JSON.stringify(value)}`,
  );
}

/** 值可以是几种结构之一（oneOf）、一种都对不上时，每种都会报一遍错。只留差得最少的那一种 */
function closestBranch(all: ErrorObject[]): ErrorObject[] {
  // if 只说「没有匹配 then」，具体原因在别的几条里
  const errors = all.filter(({ keyword }) => keyword !== 'if');
  const union = errors.find(({ keyword }) => keyword === 'oneOf');
  if (union === undefined) return errors;
  const others = errors.filter((error) => error !== union);
  const inside = others.filter(({ instancePath }) => instancePath.startsWith(union.instancePath));
  const branches = Map.groupBy(inside, ({ schemaPath }) => /\$defs\/[^/]+/.exec(schemaPath)?.[0]);
  const [closest = [union]] = [...branches.values()].sort((a, b) => a.length - b.length);
  return [...others.filter((error) => !inside.includes(error)), ...closest];
}

const TYPES: Record<string, string> = {
  number: '数字',
  integer: '整数',
  string: '字符串',
  boolean: 'true 或 false',
  object: '对象',
  array: '数组',
  null: 'null',
};

function describeError({ instancePath, keyword, params, message }: ErrorObject): string {
  const at = instancePath === '' ? '最外层' : instancePath.slice(1).replaceAll('/', '.');
  const { missingProperty, additionalProperty, type } = params as Record<string, unknown>;
  if (keyword === 'required') return `${at} 缺少字段 ${String(missingProperty)}`;
  if (keyword === 'additionalProperties') return `${at} 多了字段 ${String(additionalProperty)}`;
  if (keyword === 'type') {
    const names = [type].flat().map((name) => TYPES[String(name)] ?? String(name));
    return `${at} 应是${names.join('或')}`;
  }
  return `${at} ${message ?? ''}`.trim();
}
