// 用 ajv 检查数据是否符合 Schema。ajv 装在契约包 packages/contracts 里，从那里取用。
import { createRequire } from 'node:module';

const contracts = new URL('../../../../packages/contracts/', import.meta.url);
const require = createRequire(new URL('package.json', contracts));

interface Validator {
  (data: unknown): boolean;
  errors?:
    | {
        instancePath: string;
        message?: string;
        params: Record<string, string | number | undefined>;
      }[]
    | null;
}
interface Ajv {
  compile(schema: object): Validator;
}

const { Ajv2020 } = require('ajv/dist/2020.js') as {
  Ajv2020: new (options: object) => Ajv;
};
const addFormats = require('ajv-formats') as (ajv: Ajv) => Ajv;
const ajv = addFormats(new Ajv2020({ allErrors: true }));
const compiled = new WeakMap<object, Validator>();

// region validate
export function validate(schema: object, data: unknown): string | null {
  const check = compiled.get(schema) ?? ajv.compile(schema);
  compiled.set(schema, check);
  if (check(data)) return null;
  return (check.errors ?? [])
    .map(({ instancePath, message, params }) => {
      const extra = params['additionalProperty'] ?? params['allowedValue'];
      return `${instancePath || '/'} ${message ?? ''}${extra === undefined ? '' : `（${extra}）`}`;
    })
    .join('；');
}
// endregion validate

/** 契约包里的 Schema，例如 error-response */
export function contractSchema(name: string): object {
  return require(`./src/schemas/${name}.schema.json`) as object;
}
