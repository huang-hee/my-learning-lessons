import { schemaProblem } from './json-schema.ts';
import type { StructuredOutputParameters } from './parameterized.ts';
import { isRecord, RequestError } from './validate.ts';

/**
 * 核对 structured-output 场景的参数和请求里的 response_format 对得上：
 * 该符合 Schema 的确实符合，声明了 flaw: "schema" 的确实不符合。对不上时返回 400，免得演示和判题用错了数据还通过。
 */
export function checkStructuredOutput(
  { text, flaw, ignoresStrict }: StructuredOutputParameters,
  responseFormat: unknown,
): void {
  const format = isRecord(responseFormat) ? responseFormat : {};
  if (format.type !== 'json_schema' && format.type !== 'json_object') return;

  const { schema, strict } = isRecord(format.json_schema) ? format.json_schema : {};
  const problem = problemOf(text, format.type === 'json_schema' ? schema : { type: 'object' });
  if (flaw !== 'schema') {
    if (problem === undefined) return;
    throw mismatch(
      `value 不符合请求要求的格式（${problem}）。要演示这种情形，加上 "flaw":"schema"`,
    );
  }
  if (problem === undefined) {
    throw mismatch('声明了 "flaw":"schema"，value 却符合请求要求的格式');
  }
  if (strict === true && !ignoresStrict) {
    throw mismatch(
      '请求带了 strict: true，正常输出一定符合 Schema。' +
        '要演示不符合的输出，请求里不用 strict；要模拟不遵守 strict 的兼容服务，加上 "ignoresStrict":true',
    );
  }
}

function problemOf(text: string, schema: unknown): string | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return '不是合法的 JSON';
  }
  return schemaProblem(value, schema);
}

function mismatch(message: string): RequestError {
  return new RequestError('invalid_request', `场景 structured-output 的参数不合法：${message}`);
}
