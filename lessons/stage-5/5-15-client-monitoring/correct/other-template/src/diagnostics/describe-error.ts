// 句式用正则认，占位写成 <name>；堆栈开头要和消息一字不差；对不上文件命名规则的位置不报；组件线索只取最近一个算指纹
import { COMPONENT_NAME, ERROR_CODES, ERROR_TYPES, OWN_FILE } from './catalog.ts';
import { hash } from './hash.ts';
import type { ErrorInfo } from './report.ts';

const SENTENCES: [RegExp, string][] = [
  [/^Cannot read properties of undefined /, 'Cannot read properties of undefined (reading <name>)'],
  [/^Cannot read properties of null /, 'Cannot read properties of null (reading <name>)'],
  [/ is not defined$/, '<name> is not defined'],
  [/ is not a function$/, '<name> is not a function'],
  [/^Minified React error #/, 'Minified React error'],
];
const text = (value: unknown) => (typeof value === 'string' ? value : '');

function places(stack: string): string[] {
  const found: string[] = [];
  for (const line of stack.split('\n')) {
    if (!/^ +at |^[^:@]*@/.test(line)) break;
    const at = line.lastIndexOf(`${location.origin}/assets/`);
    const [, file = '', row, column] =
      /^([^?#:]+)(?:[?#].*)?:(\d+):(\d+)\)?$/.exec(
        at < 0 ? '' : line.slice(at + location.origin.length),
      ) ?? [];
    if (OWN_FILE.test(file) && found.length < 5) found.push(`${file}:${row}:${column}`);
  }
  return found;
}

export function describeError(error: unknown, componentStack?: string): ErrorInfo {
  const fields = (error instanceof Error ? error : {}) as Record<string, unknown>;
  const said = typeof error === 'string' ? error : text(fields['message']);
  const stack = text(fields['stack']);
  const start = stack.indexOf('\n    at ');
  const head = said === '' ? /^\w*\n/ : /^\w*: /;
  const rest = stack.replace(head, '');
  const matches = rest !== stack && rest.startsWith(said === '' ? ' ' : `${said}\n`);
  const frames = places(
    start < 0 ? stack : matches ? rest.slice(said === '' ? 0 : said.length + 1) : '',
  );
  const components = (componentStack ?? '')
    .split('\n')
    .flatMap((line) => {
      const name = line
        .trim()
        .replace(/^at |[@(].*$/g, '')
        .trim();
      return COMPONENT_NAME.test(name) ? [[name, ...places(line)].join(' ')] : [];
    })
    .slice(0, 5);
  const type =
    error instanceof Error
      ? ERROR_TYPES.includes(error.name)
        ? error.name
        : 'Error'
      : typeof error;
  const code = ERROR_CODES.includes(text(fields['code'])) ? text(fields['code']) : undefined;
  const message = SENTENCES.find(([pattern]) => pattern.test(said))?.[1];
  const key = [type, code, frames.slice(0, 3), frames.length === 0 && message, components[0]];
  return {
    type,
    ...(code && { code }),
    ...(message && { message }),
    frames,
    ...(components.length > 0 && { components }),
    fingerprint: hash(JSON.stringify(key)).toString(16).padStart(8, '0'),
  };
}
