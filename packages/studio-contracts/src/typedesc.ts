import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import type { Json, TypeDescriptor } from './index.ts';
import { toIssues, type ValidationIssue } from './validate.ts';

export interface JsonSchema {
  [keyword: string]: Json | JsonSchema | JsonSchema[] | undefined;
}

/** 转成可以交给 ajv 的 JSON Schema：any 转成不带 type 的空 Schema，其余关键字原样留下 */
export function toJsonSchema(descriptor: TypeDescriptor): JsonSchema {
  const { type, properties, items, ...rest } = descriptor;
  const schema: JsonSchema = { ...(type === 'any' ? {} : { type }), ...rest };
  if (properties !== undefined) {
    schema.properties = Object.fromEntries(
      Object.entries(properties).map(([name, property]) => [name, toJsonSchema(property)]),
    );
  }
  if (items !== undefined) schema.items = toJsonSchema(items);
  return schema;
}

const ajv = new Ajv2020({ allErrors: true, strictTypes: false });
const compiled = new WeakMap<TypeDescriptor, ValidateFunction>();

/** 拿一个值去对照类型描述，返回空数组就是符合。对象里没列出的属性可以出现，不检查 */
export function validateValue(descriptor: TypeDescriptor, value: unknown): ValidationIssue[] {
  let validate = compiled.get(descriptor);
  if (validate === undefined) {
    validate = ajv.compile(toJsonSchema(descriptor));
    compiled.set(descriptor, validate);
  }
  return validate(value) ? [] : toIssues(validate.errors);
}
