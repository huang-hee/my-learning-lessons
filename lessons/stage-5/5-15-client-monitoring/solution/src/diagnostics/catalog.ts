// 能上报的事件、字段、错误类名、句式和文件名都登记在这里，新增一个要改这个文件，评审时看得见。练习里不用改。

// region rules
/** 没有「任意文字」这一种：要报文字，就把可能的取值列出来 */
export type Rule = 'count' | 'ms' | 'ratio' | { oneOf: readonly string[] };
// endregion rules

type Entry = { kind: 'action' | 'metric'; fields: Record<string, Rule> };

// region catalog
export const CATALOG: Record<string, Entry> = {
  run_opened: { kind: 'action', fields: {} },
  citation_opened: { kind: 'action', fields: { position: 'count' } },
  // 用户问了什么不报，只报有多长
  question_sent: { kind: 'action', fields: { chars: 'count' } },
  request_finished: {
    kind: 'metric',
    fields: { operation: { oneOf: ['load_run', 'reply'] }, status: 'count', duration: 'ms' },
  },
  page_vitals: {
    kind: 'metric',
    fields: { lcp: 'ms', inp: 'ms', cls: 'ratio', longTasks: 'count' },
  },
  reply_finished: {
    kind: 'metric',
    fields: {
      first: 'ms',
      duration: 'ms',
      stalls: 'count',
      speed: 'count',
      outcome: { oneOf: ['completed', 'cancelled', 'interrupted'] },
    },
  },
};
// endregion catalog

// region error-names
/** 能上报的类名。没登记的一律写成 Error */
export const ERROR_TYPES = [
  ...['Error', 'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'URIError'],
  ...['AggregateError', 'AbortError', 'NetworkError', 'NotAllowedError', 'QuotaExceededError'],
  ...['TimeoutError', 'NotFoundError', 'InvalidStateError', 'SecurityError', 'DataCloneError'],
  ...['GatewayError', 'ResourceError'],
];

/** 业务错误的代号。没登记的不报 */
export const ERROR_CODES = [
  ...['model_timeout', 'rate_limited', 'server_error', 'network_error', 'stream_interrupted'],
];
// endregion error-names

// region files
/** 构建产物叫 /assets/名字-八位哈希.js，开发时的源码在这几个目录里。改了目录或 Vite 的文件名配置，这里要跟着改 */
export const OWN_FILE =
  /^\/(assets\/[\w.-]{1,40}-[\w-]{8}\.(js|css)|src\/(app|diagnostics|gateway|run|session|ui)\/[\w-]{1,40}\.tsx?)$/;

/** 组件名要像一个标识符。displayName 可以写成任何文字 */
export const COMPONENT_NAME = /^[A-Z_$][\w$]{0,39}$/;
// endregion files

// region messages
/** 浏览器自己写的句式。星号处可能有用户内容，报上去的还是这个星号 */
const SCRIPT = [
  'Cannot read properties of undefined (reading *)',
  'Cannot read properties of null (reading *)',
  'Cannot set properties of undefined (setting *)',
  'Cannot set properties of null (setting *)',
  'Cannot destructure property * of * as it is undefined.',
  'Cannot destructure property * of * as it is null.',
  'Cannot convert undefined or null to object',
  'Cannot access * before initialization',
  'Cannot assign to read only property * of object *',
  'Cannot set property * of * which has only a getter',
  'Cannot add property *, object is not extensible',
  'Cannot delete property * of *',
  "Cannot use 'in' operator to search for * in *",
  'Cannot mix BigInt and other types, use explicit conversions',
  'Cannot convert a Symbol value to a string',
  "Class constructor * cannot be invoked without 'new'",
  'Must call super constructor in derived class before *',
  "Right-hand side of 'instanceof' is not *",
  'Reduce of empty array with no initial value',
  'Assignment to constant variable.',
  'Maximum call stack size exceeded',
  'Invalid array length',
  'Invalid time value',
  'Invalid time zone specified: *',
  'Invalid regular expression: *',
  'Unexpected identifier *',
  'toFixed() digits argument must be between 0 and 100',
  'URI malformed',
  'Converting circular structure to JSON*',
  'Do not know how to serialize a BigInt',
];
// endregion messages

const JSON_PARSE = [
  'Unexpected end of JSON input',
  'Unexpected token *',
  'Unexpected non-whitespace character after JSON at position *',
  'Unterminated string in JSON at position *',
  'Bad escaped character in JSON at position *',
  'Bad control character in string literal in JSON at position *',
  'Expected * in JSON at position *',
  '* is not valid JSON',
];

const PAGE = [
  'Failed to fetch dynamically imported module*',
  'Failed to fetch*',
  'signal is aborted without reason',
  'signal timed out',
  'All promises were rejected',
  'ResizeObserver loop completed with undelivered notifications.',
  // 浏览器自带的翻译改了页面，React 再去动那个节点时最常见
  "Failed to execute 'removeChild' on 'Node': *",
  "Failed to execute 'insertBefore' on 'Node': *",
  "Failed to execute 'setItem' on 'Storage': * exceeded the quota.",
  'Failed to execute * on *: *',
  'Failed to construct *: *',
  'Script error.',
  ...['img load failed', 'script load failed', 'link load failed'],
];

/** 开发时是整句话，生产环境只剩编号 */
const REACT = [
  'Objects are not valid as a React child*',
  'Minified React error #31;*',
  'Maximum update depth exceeded*',
  'Minified React error #185;*',
  'Minified React error #*',
];

const FIREFOX = [
  "can't access property *",
  "can't access lexical declaration * before initialization",
  'invalid assignment to const *',
  'too much recursion',
  'JSON.parse: * of the JSON data',
  'error loading dynamically imported module: *',
  'NetworkError when attempting to fetch resource.',
  '* is undefined',
  '* is null',
];

const SAFARI = [
  'undefined is not an object*',
  'null is not an object*',
  "Can't find variable: *",
  'JSON Parse error: *',
  'Maximum call stack size exceeded.',
  'Cannot access * before initialization.',
  'Cannot destructure property * from null or undefined value',
  'Attempted to assign to readonly property.',
  'Load failed',
  '* is not a function. (In *',
];

/** 从上往下找第一个对得上的。星号开头的最宽，放在最后 */
export const MESSAGES = [
  ...[...SCRIPT, ...JSON_PARSE, ...PAGE, ...REACT, ...FIREFOX, ...SAFARI],
  ...['* is not defined', '* is not a function', '* is not a constructor', '* is not iterable'],
  '* is not iterable (cannot read property *',
];
