/**
 * javac 说 switch 没有覆盖全部情况时，不说缺的是哪几个。这里从源码里找出来：
 * 已有的 case 都属于哪个枚举或密封类型，它还有哪些没写到。
 */

/** 注释和字符串里的内容换成空格，位置不变，后面数括号才不会数错。字符串留下两边的引号 */
function blank(text: string): string {
  return text.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])+'/g,
    (part) => {
      const quote = part[0] === '/' ? ' ' : part[0]!;
      const inside = part.slice(1, -1).replace(/[^\n]/g, ' ');
      return `${quote}${inside}${quote}`.slice(0, part.length);
    },
  );
}

const OPEN = '([{';
const CLOSE = ')]}';

/** 从左括号到配对的右括号，不含两边的括号 */
function enclosed(code: string, start: number): string {
  let depth = 0;
  for (let index = start; index < code.length; index += 1) {
    if (OPEN.includes(code[index]!)) depth += 1;
    else if (CLOSE.includes(code[index]!)) depth -= 1;
    if (depth === 0) return code.slice(start + 1, index);
  }
  return code.slice(start + 1);
}

/** 只在括号外面按分隔符切开 */
function splitOutside(code: string, separator: string): string[] {
  const parts = [''];
  let depth = 0;
  for (const char of code) {
    if (OPEN.includes(char)) depth += 1;
    else if (CLOSE.includes(char)) depth -= 1;
    if (depth === 0 && char === separator) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts;
}

interface Label {
  kind: 'literal' | 'constant' | 'type';
  name: string;
  /** 带 when：只管符合条件的那一部分 */
  guarded: boolean;
}

function readLabels(code: string, line: number): Label[] {
  const start = code
    .split('\n')
    .slice(0, line - 1)
    .join('\n').length;
  const found = /\bswitch\s*(?=\()/.exec(code.slice(start));
  if (found === null) return [];
  const selector = start + found.index + found[0].length;
  const open = code.indexOf('{', selector + enclosed(code, selector).length + 2);
  if (open === -1) return [];
  // 里层的花括号换成空格：嵌套的 switch 不归这一个管
  let depth = 0;
  const body = [...enclosed(code, open)]
    .map((char) => {
      if (char === '}') depth -= 1;
      const kept = depth === 0;
      if (char === '{') depth += 1;
      return kept ? char : ' ';
    })
    .join('');
  return [...body.matchAll(/\bcase\s+([\s\S]*?)\s*(?:->|:)/g)].flatMap(([, text]) => {
    const [pattern = '', guard] = text!.split(/\bwhen\b/);
    return splitOutside(pattern, ',').flatMap((part): Label[] => {
      const item = part.trim();
      const guarded = guard !== undefined;
      if (/^["'\d-]/.test(item)) return [{ kind: 'literal', name: item, guarded }];
      const [, name, rest] = /^(?:final\s+)?((?:\w+\.)*\w+)([\s\S]*)$/.exec(item) ?? [];
      if (name === undefined || name === 'null') return [];
      const kind = rest!.trim() === '' ? 'constant' : 'type';
      return [{ kind, name: name.replace(/^.*\./, ''), guarded }];
    });
  });
}

/** 枚举的常量、密封类型的直接子类型 */
interface Closed {
  kind: 'constant' | 'type';
  members: string[];
}

function readClosedTypes(files: Iterable<string>): Map<string, Closed> {
  const types = new Map<string, Closed>();
  for (const text of files) {
    const code = blank(text);
    for (const match of code.matchAll(/\benum\s+(\w+)[^{;]*(?=\{)/g)) {
      const body = splitOutside(enclosed(code, match.index + match[0].length), ';')[0]!;
      const members = splitOutside(body, ',').flatMap(
        (part) => /^\s*(?:@\w+(?:\([^)]*\))?\s*)*(\w+)/.exec(part)?.[1] ?? [],
      );
      types.set(match[1]!, { kind: 'constant', members });
    }
    const declared = [...code.matchAll(/\b(?:record|class|interface|enum)\s+(\w+)([^{;]*)\{/g)].map(
      ([, name, header]) => ({ name: name!, header: header! }),
    );
    for (const match of code.matchAll(
      /\bsealed\s[^{;]*?\b(?:interface|class)\s+(\w+)([^{;]*)\{/g,
    )) {
      const [, name, header] = match;
      const permits = /\bpermits\s+([\s\S]+)$/.exec(header!)?.[1];
      // 不写 permits 时，子类型都在同一个文件里
      const members =
        permits === undefined
          ? declared
              .filter((type) =>
                new RegExp(String.raw`\b(?:implements|extends)\b[\s\S]*\b${name}\b`).test(
                  type.header,
                ),
              )
              .map((type) => type.name)
          : permits.split(',').map((item) => item.trim().replace(/^.*\./, ''));
      types.set(name!, { kind: 'type', members });
    }
  }
  return types;
}

const KEEP_CLOSED = '枚举和密封类型不要加 default：加了以后再新增一种，编译器就不会提醒这里漏了';

/** line 是 switch 所在的行；files 是练习里全部的源码 */
export function explainUncovered(text: string, line: number, files: Iterable<string>): string {
  const labels = readLabels(blank(text), line);
  if (labels.some(({ kind }) => kind === 'literal')) {
    return 'switch 没有覆盖所有可能的值：字符串、数字这样的值列不完，加 default 处理其余的情况';
  }
  const types = readClosedTypes(files);
  const covered = new Set(labels.filter(({ guarded }) => !guarded).map(({ name }) => name));
  /** 一种类型还没有覆盖到的部分；它自己也是密封类型时，把它的子类型写全也算 */
  const uncovered = (name: string): string[] => {
    if (covered.has(name)) return [];
    const type = types.get(name);
    if (type === undefined || type.members.length === 0) return [name];
    const left = type.members.flatMap(uncovered);
    return left.length === type.members.length ? [name] : left;
  };
  const contains = (type: Closed, name: string): boolean =>
    type.members.some((member) => {
      const inner = types.get(member);
      return member === name || (inner?.kind === 'type' && contains(inner, name));
    });
  const candidates = [...types.values()].filter(
    (type) =>
      labels.length > 0 &&
      labels.every(({ kind, name }) => kind === type.kind && contains(type, name)),
  );
  const missing = candidates.length === 1 ? candidates[0]!.members.flatMap(uncovered) : [];
  if (missing.length === 0) {
    return `switch 没有覆盖所有可能的值：补上缺的分支。${KEEP_CLOSED}。其他类型列不完，才用 default`;
  }
  const partial = missing.filter((name) => labels.some((label) => label.name === name));
  return [
    `switch 没有覆盖所有可能的值，缺少 ${missing.join('、')}：补上分支。${KEEP_CLOSED}`,
    ...(partial.length === 0
      ? []
      : [`带 when 的分支只管符合条件的那些，${partial.join('、')} 还要有一个不带 when 的分支`]),
  ].join('。');
}
