// region imports
import { COMPONENT_NAME, ERROR_CODES, ERROR_TYPES, MESSAGES, OWN_FILE } from './catalog.ts';
import { hash } from './hash.ts';
import { LIMIT, type ErrorInfo } from './report.ts';
// endregion imports

// region message
/** 每次打开页面随机生成，只在内存里。没有它，拿一份人名表挨个算就能猜出原文 */
const SALT = crypto.randomUUID();

/** 报上去的是登记过的句式本身，不是从消息里截出来的 */
function cleanMessage(text: string): Pick<ErrorInfo, 'message' | 'digest'> {
  if (text === '') return {};
  const message = MESSAGES.find((sentence) => fits(text, sentence));
  if (message) return { message };
  return { message: `[unrecognized, ${text.length} chars]`, digest: hex(SALT + text + SALT) };
}

/** 星号可以有几个，按顺序往后找。不拼成正则：消息可能很长，也可能是用户写的 */
function fits(text: string, sentence: string): boolean {
  const [start = '', ...middle] = sentence.split('*');
  const end = middle.pop();
  if (end === undefined) return text === sentence;
  let from = start.length;
  if (!text.startsWith(start) || !text.slice(from).endsWith(end)) return false;
  return middle.every((part) => {
    const at = text.indexOf(part, from);
    from = at + part.length;
    return at >= 0;
  });
}

const hex = (text: string) => hash(text).toString(16).padStart(8, '0');
// endregion message

// region frames
/** Chrome 写成「at 函数 (网址:行:列)」，Firefox 和 Safari 写成「函数@网址:行:列」 */
const FRAME =
  /^\s*(?:at .*?\(?|[^@]*@)(https?:\/\/[^\s/]+)(\/[^\s()?#]*)[^\s()]*:(\d{1,7}):(\d{1,7})\)?$/;
const unlisted = (text: string) => `unlisted(${text.length})`;

/** 这一行指向自己站点的哪里。去掉域名和查询参数；对不上文件命名规则的，可能是页面地址，只报多长 */
function ownFrame(line: string): string | undefined {
  const [, origin, path, row, column] = FRAME.exec(line) ?? [];
  if (origin !== location.origin || !path) return undefined;
  return OWN_FILE.test(path) ? `${path}:${row}:${column}` : unlisted(path);
}

/** 只留调用栈那几行，消息和拼在后面的「Caused by」都不要 */
function callStack(stack: string, message: string): string[] {
  const lines = stack.split('\n');
  // 一层都没有时堆栈只剩「Error: 消息」，消息里也可能有 @，所以 @ 前面不能有冒号
  let call = /^[^:@]*@/;
  if (lines.some((line) => /^\s+at /.test(line))) {
    call = /^\s+at /;
    // Chrome 的堆栈开头是「类名: 消息」。消息后来被改过，就分不清哪几行是原来的消息里夹带的，全部不要
    const head = lines.splice(0, message.split('\n').length).join('\n');
    if (head.replace(/^[^\n:]*(: )?/, '') !== message) return [];
  }
  const end = lines.findIndex((line) => !call.test(line));
  return end < 0 ? lines : lines.slice(0, end);
}
// endregion frames

// region components
/** 组件线索一行一个组件。React 找不到有些组件的位置，那一行只有名字 */
function ownComponent(line: string): string {
  const name = line
    .replace(/^\s*(?:at )?/, '')
    .replace(/(@| ?\(?)(https?:\/\/|unknown:|<anonymous>).*$/, '');
  // 小写开头的是 div 这类标签，或者压缩后的函数名
  const isTag = name === '' || /^[a-z][\w-]*$/.test(name);
  const shown = COMPONENT_NAME.test(name) ? name : unlisted(name);
  return [isTag ? '' : shown, ownFrame(line)].filter(Boolean).join(' ');
}
// endregion components

// region describe
export function describeError(error: unknown, componentStack = ''): ErrorInfo {
  try {
    return read(error, componentStack);
  } catch {
    // 错误对象的字段可能是任何东西，读它时出错也不能影响页面
    return { type: 'Error', frames: [], fingerprint: hex('unreadable') };
  }
}

function read(error: unknown, componentStack: string): ErrorInfo {
  const known = error instanceof Error;
  const text = known ? error.message : typeof error === 'string' ? error : '';
  const type = known ? (ERROR_TYPES.find((name) => name === error.name) ?? 'Error') : typeof error;
  const code = known && 'code' in error ? ERROR_CODES.find((name) => name === error.code) : '';
  const said = cleanMessage(text);
  const calls = known ? callStack(error.stack ?? '', text) : [];
  const frames = calls.flatMap((line) => ownFrame(line) ?? []).slice(0, LIMIT.frames);
  const clues = componentStack.split('\n').map(ownComponent);
  const components = clues.filter((clue) => clue !== '').slice(0, LIMIT.frames);
  // 有位置就按位置分；没有位置，只能按句式分。摘要每次访问都不同，不能放进来
  const listed = frames.filter((frame) => frame.startsWith('/')).slice(0, 3);
  const place = listed.length > 0 ? listed : [said.digest ? '' : (said.message ?? '')];
  return {
    type,
    ...(code && { code }),
    ...said,
    frames,
    ...(components.length > 0 && { components }),
    // React 自己抛的错，位置全在 React 里，要靠组件区分
    fingerprint: hex([type, code, ...place, ...components.slice(0, 2)].join('|')),
  };
}
// endregion describe
