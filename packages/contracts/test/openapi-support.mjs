import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { load } from 'js-yaml';

const specificationUrl = new URL('../openapi.yaml', import.meta.url);
export const openapi = load(readFileSync(specificationUrl, 'utf8'));

// OpenAPI 的 Schema 放在 components.schemas，校验器用同一个文档地址解析路径和相对引用。
const ajv = addFormats(new Ajv2020({ allErrors: true }));
ajv.addKeyword('components');
ajv.addSchema({ components: { schemas: openapi.components.schemas } }, specificationUrl.href);
for (const name of [
  'knowledge',
  'error-response',
  'event-envelope',
  'request-context',
  'idempotency',
  'task',
  'enterprise',
  'desktop',
  'workspace',
  'agent-project',
]) {
  const url = new URL(`../src/schemas/${name}.schema.json`, import.meta.url);
  ajv.addSchema(JSON.parse(readFileSync(url, 'utf8')), url.href);
}

export function resolveReference(object) {
  if (!object?.$ref?.startsWith('#/')) return object;
  return object.$ref
    .slice(2)
    .split('/')
    .reduce((node, key) => node[key], openapi);
}

export function validateJson(media, data) {
  assert.ok(media?.schema, '缺少 JSON 响应或请求的 Schema');
  const schema = JSON.parse(
    JSON.stringify(media.schema, (key, value) =>
      key === '$ref' ? new URL(value, specificationUrl).href : value,
    ),
  );
  const validate = ajv.compile(schema);
  return validate(data) ? null : ajv.errorsText(validate.errors);
}

/** 校验没有被 OpenAPI 引用的 Schema。 */
export function validateSchema(name, data) {
  const url = new URL(`../src/schemas/${name}.schema.json`, import.meta.url);
  const validate = ajv.getSchema(url.href);
  return validate(data) ? null : ajv.errorsText(validate.errors);
}

export function requestMedia(path, method) {
  const operation = openapi.paths[path][method];
  return resolveReference(operation.requestBody)?.content['application/json'];
}

export function responseMedia(path, method, status) {
  const response = openapi.paths[path][method].responses[status];
  return resolveReference(response)?.content['application/json'];
}
