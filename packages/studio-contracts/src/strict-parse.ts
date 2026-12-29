// 资产正文的入口：JSON.parse 会悄悄放过的写法在这里拒绝。

/** 前三种是文本本身的问题，后三种是数字不合规 */
export type StrictParseReason =
  | 'syntax'
  | 'duplicate_key'
  | 'lone_surrogate'
  | 'not_integer'
  | 'negative_zero'
  | 'unsafe_integer';

export interface StrictParseIssue {
  reason: StrictParseReason;
  /** 报成诊断时用的码 */
  code: 'invalid_json' | 'schema_violation';
  message: string;
  /** 出问题的值的 JSON Pointer；语法错误时是正在读的那个值 */
  pointer: string;
  /** 从 1 起 */
  line: number;
  /** 从 1 起，按码点数 */
  column: number;
}

/**
 * 问题按在原文里出现的先后排。遇到语法错误就停，其余的接着往下读。
 * 问题都只在数字上时另给出 value，调用方可以接着过 Schema，一次报全。
 */
export type StrictParseResult =
  { ok: true; value: unknown } | { ok: false; issues: StrictParseIssue[]; value?: unknown };

/**
 * 最外层的对象或数组是第 1 层。各语言的 JSON 库各有上限，最小的一个到 128 层就拒；
 * 这里要更小，给外面再包的几层留出余地：定义放在编译请求里，计划放在发起运行的请求里。
 */
const MAX_DEPTH = 64;

const ESCAPES: Record<string, string> = {
  '"': '"',
  '\\': '\\',
  '/': '/',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
};

class JsonSyntaxError extends Error {}

export function strictParse(text: string): StrictParseResult {
  const issues: StrictParseIssue[] = [];
  let position = 0;

  function report(reason: StrictParseReason, message: string, pointer: string, at: number): void {
    const before = text.slice(0, at);
    const lineStart = before.lastIndexOf('\n') + 1;
    const textual =
      reason === 'syntax' || reason === 'duplicate_key' || reason === 'lone_surrogate';
    issues.push({
      reason,
      code: textual ? 'invalid_json' : 'schema_violation',
      message,
      pointer,
      line: before.split('\n').length,
      column: [...before.slice(lineStart)].length + 1,
    });
  }

  function fail(message: string, pointer: string, at = position): never {
    report('syntax', message, pointer, at);
    throw new JsonSyntaxError(message);
  }

  function skipSpace(): void {
    while (' \t\n\r'.includes(text.charAt(position)) && position < text.length) position++;
  }

  function unexpected(expected: string, pointer: string): never {
    if (position >= text.length) return fail(`内容提前结束，这里应该是${expected}`, pointer);
    const found = String.fromCodePoint(text.codePointAt(position) as number);
    return fail(`这里应该是${expected}，读到的是 ${JSON.stringify(found)}`, pointer);
  }

  /** depth：这个值如果是对象或数组，它是第几层 */
  function readValue(pointer: string, depth: number): unknown {
    const char = text.charAt(position);
    if (depth > MAX_DEPTH && (char === '{' || char === '[')) {
      return fail(`嵌套超过 ${MAX_DEPTH} 层`, pointer);
    }
    if (char === '{') return readObject(pointer, depth);
    if (char === '[') return readArray(pointer, depth);
    if (char === '"') return readString(pointer);
    if (char === '-' || (char >= '0' && char <= '9')) return readNumber(pointer);
    for (const [word, value] of [
      ['true', true],
      ['false', false],
      ['null', null],
    ] as const) {
      if (text.startsWith(word, position)) {
        position += word.length;
        return value;
      }
    }
    return unexpected('一个值', pointer);
  }

  function readObject(pointer: string, depth: number): Record<string, unknown> {
    const object: Record<string, unknown> = {};
    position++;
    skipSpace();
    if (text.charAt(position) === '}') {
      position++;
      return object;
    }
    for (;;) {
      if (text.charAt(position) !== '"') return unexpected('带双引号的键', pointer);
      const keyAt = position;
      const key = readString(pointer);
      const child = `${pointer}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`;
      if (Object.hasOwn(object, key)) {
        report('duplicate_key', `键 ${JSON.stringify(key)} 重复出现`, child, keyAt);
      }
      skipSpace();
      if (text.charAt(position) !== ':') return unexpected('冒号', child);
      position++;
      skipSpace();
      const value = readValue(child, depth + 1);
      // 直接赋值会让 __proto__ 变成改原型
      Object.defineProperty(object, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      skipSpace();
      const next = text.charAt(position);
      if (next !== ',' && next !== '}') return unexpected('逗号或 }', pointer);
      position++;
      if (next === '}') return object;
      skipSpace();
    }
  }

  function readArray(pointer: string, depth: number): unknown[] {
    const array: unknown[] = [];
    position++;
    skipSpace();
    if (text.charAt(position) === ']') {
      position++;
      return array;
    }
    for (;;) {
      array.push(readValue(`${pointer}/${array.length}`, depth + 1));
      skipSpace();
      const next = text.charAt(position);
      if (next !== ',' && next !== ']') return unexpected('逗号或 ]', pointer);
      position++;
      if (next === ']') return array;
      skipSpace();
    }
  }

  function readString(pointer: string): string {
    const start = position;
    let value = '';
    position++;
    for (;;) {
      if (position >= text.length) return fail('字符串没有结束的双引号', pointer, start);
      const char = text.charAt(position);
      if (char === '"') break;
      if (char < ' ') return fail('字符串里的控制字符要写成转义', pointer);
      if (char !== '\\') {
        value += char;
        position++;
        continue;
      }
      const kind = text.charAt(position + 1);
      if (kind === 'u') {
        const hex = text.slice(position + 2, position + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) return fail('\\u 后面要有四位十六进制数', pointer);
        value += String.fromCharCode(Number.parseInt(hex, 16));
        position += 6;
        continue;
      }
      const escaped = ESCAPES[kind];
      if (escaped === undefined) return fail('不认识的转义', pointer);
      value += escaped;
      position += 2;
    }
    position++;
    if (!value.isWellFormed()) {
      report('lone_surrogate', '字符串里有落单的代理项，不是合法的 Unicode 文本', pointer, start);
    }
    return value;
  }

  function readNumber(pointer: string): number {
    const start = position;
    const match = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
    match.lastIndex = position;
    const literal = match.exec(text)?.[0];
    if (literal === undefined) return fail('负号后面要有数字', pointer);
    position += literal.length;
    if (/[0-9.eE+-]/.test(text.charAt(position))) return fail('数字的写法不对', pointer, start);
    const value = Number(literal);
    if (/[.eE]/.test(literal)) {
      report('not_integer', `${literal} 带小数点或指数，这里只能写整数`, pointer, start);
    } else if (Object.is(value, -0)) {
      report('negative_zero', '不能写 -0', pointer, start);
    } else if (!Number.isSafeInteger(value)) {
      report(
        'unsafe_integer',
        `${literal} 超出了整数的范围（绝对值不超过 2^53−1）`,
        pointer,
        start,
      );
    }
    return value;
  }

  let value: unknown;
  try {
    skipSpace();
    value = readValue('', 1);
    skipSpace();
    if (position < text.length) fail('一份文件里只能有一个 JSON', '');
  } catch (error) {
    if (!(error instanceof JsonSyntaxError)) throw error;
    return { ok: false, issues };
  }
  if (issues.length === 0) return { ok: true, value };
  if (issues.some((issue) => issue.code === 'invalid_json')) return { ok: false, issues };
  return { ok: false, issues, value };
}
