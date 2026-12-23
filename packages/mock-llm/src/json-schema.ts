import { isDeepStrictEqual } from 'node:util';
import { isRecord } from './validate.ts';

/**
 * 核对一个值是否符合 JSON Schema，返回第一处不符合的说明，符合时返回 undefined。
 * 只认结构化输出常用的关键字，其余（如 format、allOf）不检查。
 */
export function schemaProblem(
  value: unknown,
  schema: unknown,
  root: unknown = schema,
  path = '$',
): string | undefined {
  if (!isRecord(schema)) return schema === false ? `${path} 不允许出现` : undefined;
  if (typeof schema.$ref === 'string') {
    return schemaProblem(value, resolve(root, schema.$ref), root, path);
  }
  if (Array.isArray(schema.anyOf)) {
    const problems = schema.anyOf.map((option) => schemaProblem(value, option, root, path));
    if (!problems.includes(undefined)) return `${path} 不符合 anyOf 里的任何一项`;
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => isDeepStrictEqual(item, value))) {
    return `${path} 不在 enum 里`;
  }
  if ('const' in schema && !isDeepStrictEqual(schema.const, value)) return `${path} 不等于 const`;
  if (schema.type !== undefined) {
    const types: unknown[] = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => hasType(value, type))) return `${path} 的类型不是 ${types.join('/')}`;
  }
  if (typeof value === 'string') return stringProblem(value, schema, path);
  if (typeof value === 'number') return numberProblem(value, schema, path);
  if (Array.isArray(value)) {
    if (isBelow(schema.minItems, value.length) || isAbove(schema.maxItems, value.length)) {
      return `${path} 的元素个数超出范围`;
    }
    return firstProblem(
      value.map(
        (item, index) => () => schemaProblem(item, schema.items, root, `${path}[${index}]`),
      ),
    );
  }
  if (isRecord(value)) return objectProblem(value, schema, root, path);
}

function objectProblem(
  value: Record<string, unknown>,
  schema: Record<string, unknown>,
  root: unknown,
  path: string,
): string | undefined {
  const required = Array.isArray(schema.required) ? schema.required : [];
  const missing = required.map(String).find((key) => !Object.hasOwn(value, key));
  if (missing !== undefined) return `${path} 缺少字段 ${missing}`;
  const properties = isRecord(schema.properties) ? schema.properties : {};
  return firstProblem(
    Object.entries(value).map(([key, item]) => () => {
      const declared = Object.hasOwn(properties, key);
      if (!declared && schema.additionalProperties === false) return `${path} 多出字段 ${key}`;
      const expected = declared ? properties[key] : schema.additionalProperties;
      return schemaProblem(item, expected, root, `${path}.${key}`);
    }),
  );
}

function stringProblem(
  value: string,
  schema: Record<string, unknown>,
  path: string,
): string | undefined {
  const { length } = Array.from(value);
  if (isBelow(schema.minLength, length) || isAbove(schema.maxLength, length)) {
    return `${path} 的长度超出范围`;
  }
  if (typeof schema.pattern === 'string' && !new RegExp(schema.pattern, 'u').test(value)) {
    return `${path} 不匹配 pattern`;
  }
}

function numberProblem(
  value: number,
  schema: Record<string, unknown>,
  path: string,
): string | undefined {
  const { exclusiveMinimum: above, exclusiveMaximum: below } = schema;
  if (
    isBelow(schema.minimum, value) ||
    isAbove(schema.maximum, value) ||
    (typeof above === 'number' && value <= above) ||
    (typeof below === 'number' && value >= below)
  ) {
    return `${path} 的数值超出范围`;
  }
}

/** 给了下限而实际值低于它。 */
function isBelow(minimum: unknown, actual: number): boolean {
  return typeof minimum === 'number' && actual < minimum;
}

/** 给了上限而实际值高于它。 */
function isAbove(maximum: unknown, actual: number): boolean {
  return typeof maximum === 'number' && actual > maximum;
}

function firstProblem(checks: readonly (() => string | undefined)[]): string | undefined {
  for (const check of checks) {
    const problem = check();
    if (problem !== undefined) return problem;
  }
}

function hasType(value: unknown, type: unknown): boolean {
  switch (type) {
    case 'null':
      return value === null;
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isRecord(value);
    case 'integer':
      return Number.isInteger(value);
    default:
      return typeof value === type;
  }
}

/** 只支持指向同一份 Schema 内部的引用，如 `#/$defs/Item`。 */
function resolve(root: unknown, ref: string): unknown {
  return ref
    .split('/')
    .slice(1)
    .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
    .reduce<unknown>((node, key) => (isRecord(node) ? node[key] : undefined), root);
}
