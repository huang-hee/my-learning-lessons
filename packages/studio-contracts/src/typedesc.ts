import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import type { Json, TypeDescriptor } from './index.ts';
import { checkFinite, toIssues, type ValidationIssue } from './validate.ts';

export interface JsonSchema {
  [keyword: string]: Json | JsonSchema | JsonSchema[] | undefined;
}

/**
 * 转成可以交给 ajv 的 JSON Schema：any 转成不带 type 的空 Schema，其余关键字原样留下。
 * 名叫 __proto__ 的属性 ajv 在 properties 里会跳过，改写在 patternProperties 里。
 */
export function toJsonSchema(descriptor: TypeDescriptor): JsonSchema {
  return convert(descriptor, {});
}

/** integerLimits：描述里没写 minimum、maximum 的整数用什么 */
function convert(descriptor: TypeDescriptor, integerLimits: JsonSchema): JsonSchema {
  const { type, properties, items, ...rest } = descriptor;
  const schema: JsonSchema = {
    ...(type === 'any' ? {} : { type }),
    ...(type === 'integer' ? integerLimits : {}),
    ...rest,
  };
  if (properties !== undefined) {
    const converted = Object.entries(properties).map(
      ([name, property]) => [name, convert(property, integerLimits)] as const,
    );
    schema.properties = Object.fromEntries(converted.filter(([name]) => name !== '__proto__'));
    const proto = converted.find(([name]) => name === '__proto__');
    if (proto !== undefined) schema.patternProperties = { '^__proto__$': proto[1] };
  }
  if (items !== undefined) schema.items = convert(items, integerLimits);
  return schema;
}

// ownProperties：constructor、toString 这些名字，值里没写就是没有，不去看原型上的
const ajv = new Ajv2020({ allErrors: true, strictTypes: false, ownProperties: true });
const compiled = new WeakMap<TypeDescriptor, ValidateFunction>();

/** 超出这个范围的整数，双精度浮点数不能都精确表示 */
const SAFE_INTEGERS = { minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER };

/**
 * 拿一个值去对照类型描述，返回空数组就是符合。对象里没列出的属性可以出现，不检查类型。
 * 整数的绝对值不超过 2^53−1；any 和没列出的属性里不能有超出双精度范围的数。
 */
export function validateValue(descriptor: TypeDescriptor, value: unknown): ValidationIssue[] {
  let validate = compiled.get(descriptor);
  if (validate === undefined) {
    validate = ajv.compile(convert(descriptor, SAFE_INTEGERS));
    compiled.set(descriptor, validate);
  }
  return validate(value) ? checkFinite(value) : toIssues(validate.errors);
}
