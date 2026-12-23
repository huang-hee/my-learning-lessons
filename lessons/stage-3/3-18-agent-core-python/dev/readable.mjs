/** 契约测试的断言原文是英文或一大段事件列表的差异，换成一眼能看懂的说法 */
export function readable(result) {
  return describeSequence(result) ?? describeSchema(result) ?? translate(result);
}

/** 收到的事件对不上时，说清多了、少了、重复了哪几条，不贴两份事件列表 */
function describeSequence(result) {
  const expected = seqsOf(result.expected);
  const actual = seqsOf(result.actual);
  // 差异里只有前后几条，两边都有的是上下文
  const missing = expected.filter((seq) => !actual.includes(seq));
  const extra = actual.filter((seq) => !expected.includes(seq));
  const repeated = [...new Set(actual)].filter(
    (seq) => count(actual, seq) > Math.max(count(expected, seq), 1),
  );
  const found = [
    ['少了', missing],
    ['不该收到却收到了', extra],
    ['重复收到', repeated],
  ].filter(([, seqs]) => seqs.length > 0);
  if (found.length > 0) {
    return {
      ...result,
      message: join(result.message, '收到的事件和应该收到的对不上。'),
      expected: '应该收到的事件各收到一次，按序号从小到大',
      actual: found.map(([label, seqs]) => `${label}序号 ${ranges(seqs)}`).join('\n'),
    };
  }
  const position = actual.findIndex((seq, index) => index > 0 && seq < actual[index - 1]);
  if (position === -1) return undefined;
  return {
    ...result,
    message: join(result.message, '收到的事件顺序不对。'),
    expected: '序号从小到大',
    actual: `序号 ${actual[position - 1]} 之后收到的是 ${actual[position]}`,
  };
}

/** 事件列表里的 "seq": 3，或者只有序号的列表 */
function seqsOf(text) {
  if (typeof text !== 'string') return [];
  const events = [...text.matchAll(/^\s*"seq": (\d+),?$/gm)];
  const matches = events.length > 0 ? events : [...text.matchAll(/^ {2,}(\d+),?$/gm)];
  return matches.map(([, seq]) => Number(seq));
}

const count = (seqs, wanted) => seqs.filter((seq) => seq === wanted).length;

/** 1、2、3、7 显示成「1～3、7」，最多 5 段 */
function ranges(seqs) {
  const parts = [];
  for (const seq of seqs.toSorted((a, b) => a - b)) {
    const last = parts.at(-1);
    if (last !== undefined && seq === last[1] + 1) last[1] = seq;
    else parts.push([seq, seq]);
  }
  const shown = parts.slice(0, 5).map(([from, to]) => (from === to ? `${from}` : `${from}～${to}`));
  return shown.join('、') + (parts.length > 5 ? ' 等' : '');
}

/** 契约测试的 Schema 说明里还是英文的几种 */
const SCHEMA_ERRORS = [
  [/must NOT have fewer than (\d+) characters/, (size) => `不能少于 ${size} 个字符`],
  [/must be equal to (?:constant|one of the allowed values)/, () => '不是规格允许的取值'],
  [/must match pattern (.+)/, (pattern) => `格式不对，应匹配 ${pattern}`],
  [/must match format (.+)/, (format) => `格式不对，应是 ${format}`],
];

function describeSchema(result) {
  const match = /^(.*?不符合规格：)(.*?)(\n[\s\S]*)?$/.exec(result.message ?? '');
  if (match === null) return undefined;
  const [, title, detail, rest = ''] = match;
  const problems = detail.split('；').map((problem) => {
    for (const [pattern, describe] of SCHEMA_ERRORS) {
      const found = pattern.exec(problem);
      if (found !== null) return problem.replace(pattern, describe(found[1]));
    }
    return problem;
  });
  return { ...result, message: `${title}${problems.join('；')}${rest}` };
}

const PATTERNS = [
  [/^expected (.*) not to (?:include|contain|contain equal) (.*)$/s, (_, part) => `不包含 ${part}`],
  [/^expected (.*) not to match (.*)$/s, (_, part) => `不符合 ${part}`],
  [/^expected (.*) not to (?:be|equal|deeply equal|strictly equal) (.*)$/s, (_, v) => `不是 ${v}`],
  [/^expected (.*) to have a length of (\S+) but got (\S+)$/s, (_, size) => `有 ${size} 项`],
  [/^expected (.*) to (?:include|contain|contain equal) (.*)$/s, (_, part) => `包含 ${part}`],
  [/^expected (.*) to match (.*)$/s, (_, part) => `符合 ${part}`],
  [/^expected (.*) to be greater than or equal to (.*)$/s, (_, value) => `不小于 ${value}`],
  [/^expected (.*) to be less than or equal to (.*)$/s, (_, value) => `不大于 ${value}`],
  [/^expected (.*) to be greater than (.*)$/s, (_, value) => `大于 ${value}`],
  [/^expected (.*) to be less than (.*)$/s, (_, value) => `小于 ${value}`],
  [/^expected (.*) to be defined$/s, () => '有这个值'],
  [/^expected (.*) to be (?:undefined|null)$/s, () => '没有这个值'],
  [/^expected (.*) to (?:be|equal|deeply equal|strictly equal) (.*)$/s, (_, value) => value],
];

function translate(result) {
  const [first = '', ...rest] = (result.message ?? '').split('\n');
  const text = first.replace(/ \/\/ Object\.is equality$/, '').replace(/^AssertionError: /, '');
  for (const [pattern, describe] of PATTERNS) {
    const match = pattern.exec(text);
    if (match === null) continue;
    return {
      ...result,
      message: ['实际得到的值和要求的不一样。', ...rest].join('\n'),
      expected: result.expected ?? describe(match[1], match[2]),
      actual: result.actual ?? (match[1] === 'undefined' ? '没有这个值' : match[1]),
    };
  }
  return result;
}

const join = (...parts) => parts.filter((part) => part?.trim()).join('\n');
