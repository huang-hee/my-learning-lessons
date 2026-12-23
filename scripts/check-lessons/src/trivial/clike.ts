// Java、Go、Rust：不引入各自的解析器，只做「找到函数体的开头」这一件事。
// 先把字符串和注释换成等长的空格，再按括号配对找函数头，位置与原文一一对应。

export type CLikeLanguage = 'java' | 'go' | 'rust';

export interface FunctionBody {
  /** 用来和起始代码里的同一个函数对应：接收者或类型不同的同名函数按出现次序区分 */
  name: string;
  /** 函数体 `{` 之后的位置，提前返回的语句插在这里 */
  insertAt: number;
  /** 函数头加函数体的原文，用来判断学习者要不要改它 */
  text: string;
  /** 插入的语句 */
  stub: string;
}

/** 把注释、字符串、字符字面量的内容换成空格，长度和换行不变 */
export function blankLiterals(source: string, language: CLikeLanguage): string {
  const out = source.split('');
  const blank = (from: number, to: number) => {
    for (let at = from; at < to && at < out.length; at += 1) if (out[at] !== '\n') out[at] = ' ';
  };
  const quoted = (start: number, quote: string): number => {
    let at = start + 1;
    while (at < source.length && source[at] !== quote) at += source[at] === '\\' ? 2 : 1;
    return at + 1;
  };
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index, index + 40);
    let end = index;
    const rawRust = language === 'rust' ? /^b?r(#*)"/.exec(rest) : null;
    if (rest.startsWith('//')) {
      end = source.indexOf('\n', index);
    } else if (rest.startsWith('/*')) {
      end = blockCommentEnd(source, index, language === 'rust');
    } else if (language === 'java' && rest.startsWith('"""')) {
      end = source.indexOf('"""', index + 3);
      end = end < 0 ? source.length : end + 3;
    } else if (rawRust !== null && !/[\w]/.test(source[index - 1] ?? '')) {
      const close = `"${rawRust[1]}`;
      end = source.indexOf(close, index + rawRust[0].length);
      end = end < 0 ? source.length : end + close.length;
    } else if (language === 'go' && rest.startsWith('`')) {
      end = source.indexOf('`', index + 1) + 1;
    } else if (rest.startsWith('"')) {
      end = quoted(index, '"');
    } else if (rest.startsWith("'")) {
      // Rust 的生命周期 'a 不是字符字面量
      const isChar = language !== 'rust' || /^'(?:\\.[^']*|[^'\\])'/u.test(rest);
      end = isChar ? quoted(index, "'") : index;
    }
    if (end < index) end = source.length;
    if (end > index) {
      blank(index, end);
      index = end;
    } else {
      index += 1;
    }
  }
  return out.join('');
}

function blockCommentEnd(source: string, start: number, nested: boolean): number {
  let depth = 1;
  let at = start + 2;
  while (at < source.length && depth > 0) {
    if (source.startsWith('*/', at)) {
      depth -= 1;
      at += 2;
    } else if (nested && source.startsWith('/*', at)) {
      depth += 1;
      at += 2;
    } else {
      at += 1;
    }
  }
  return at;
}

const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

/** 从左括号的位置找到配对的右括号，返回右括号之后的位置；找不到返回 -1 */
function matchBracket(text: string, open: number): number {
  const left = text[open]!;
  const right = PAIRS[left]!;
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === left) depth += 1;
    else if (text[at] === right) {
      depth -= 1;
      if (depth === 0) return at + 1;
    }
  }
  return -1;
}

/** 按最外层的逗号切开；括号里的逗号不算。泛型用尖括号的语言把 angle 设为 true */
function splitTopLevel(text: string, angle: boolean): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;
    if ('([{'.includes(char) || (angle && char === '<')) depth += 1;
    else if (')]}'.includes(char) || (angle && char === '>' && text[at - 1] !== '-')) depth -= 1;
    else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, at));
      start = at + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

// ---------- Java ----------

const JAVA_NOT_METHOD =
  /(?:^|[^\w])(?:class|record|interface|enum|new|if|for|while|switch|catch|try|synchronized|else|do|return|throw|case|default|assert)(?:[^\w]|$)|->|=/;
const JAVA_MODIFIERS =
  /\b(?:public|protected|private|static|final|abstract|synchronized|native|strictfp|default|sealed|non-sealed)\b/g;

function javaDefault(type: string): string {
  if (type === 'void') return 'return;';
  if (type === 'boolean') return 'return false;';
  if (/^(?:byte|short|int|long|float|double|char)$/.test(type)) return 'return 0;';
  return 'return null;';
}

function findJava(source: string, blanked: string): FunctionBody[] {
  const found: FunctionBody[] = [];
  let segment = 0;
  let index = 0;
  while (index < blanked.length) {
    const char = blanked[index];
    if (char === ';' || char === '}') segment = index + 1;
    if (char === '(') {
      // 注解参数、record 组件里可能有花括号，整段跳过
      const end = matchBracket(blanked, index);
      if (end > 0) {
        index = end;
        continue;
      }
    }
    if (char === '{') {
      // 注解的参数和修饰符不影响判断，去掉后剩下「类型 名字(参数) throws …」
      const header = blanked
        .slice(segment, index)
        .replace(/@[\w.]+(?:\s*\([^()]*(?:\([^()]*\)[^()]*)*\))?/g, ' ')
        .replace(JAVA_MODIFIERS, ' ')
        .trim();
      const method =
        /^(?:<.*>\s*)?([\w.$]+(?:\s*<.*>)?(?:\s*\[\s*\])*)\s+(\w+)\s*\(.*\)\s*(?:throws\s+[\w.,\s$]+)?$/s.exec(
          header,
        );
      const end = matchBracket(blanked, index);
      if (method !== null && end > 0 && !JAVA_NOT_METHOD.test(header.replace(/\(.*\)/s, ' '))) {
        const name = method[2]!;
        found.push({
          name,
          insertAt: index + 1,
          text: source.slice(segment, end).trim(),
          // 直接写 return 会让后面的语句「不可到达」而编译不过，所以套一层 if
          stub: ` if (true) ${javaDefault(method[1]!.trim())}`,
        });
        index = end;
        segment = end;
        continue;
      }
      segment = index + 1;
    }
    index += 1;
  }
  return found;
}

// ---------- Go ----------

function goStub(results: string): string {
  const inner = /^\((.*)\)$/s.exec(results.trim())?.[1] ?? results;
  const parts = splitTopLevel(inner, false);
  // 结尾的分号让只有一行的函数体也合法
  if (parts.length === 0) return ' if true { return };';
  const named = parts.some(
    (part) =>
      /^\w+\s+\S/.test(part) && !/^(?:chan|func|map|interface|struct)\b/.test(part.split(/\s/)[0]!),
  );
  if (named) return ' if true { return };';
  const names = parts.map((_, position) => `stub${position}`);
  const zeros = parts.map((type, position) => `var stub${position} ${type}`).join('; ');
  return ` if true { ${zeros}; return ${names.join(', ')} };`;
}

function findGo(source: string, blanked: string): FunctionBody[] {
  const found: FunctionBody[] = [];
  const header = /^func\b/gm;
  for (let match = header.exec(blanked); match !== null; match = header.exec(blanked)) {
    let at = match.index + 4;
    const skipSpace = () => {
      while (/\s/.test(blanked[at] ?? '')) at += 1;
    };
    skipSpace();
    let receiver = '';
    if (blanked[at] === '(') {
      const end = matchBracket(blanked, at);
      if (end < 0) continue;
      receiver = blanked.slice(at, end).replace(/[()*]/g, '').trim().split(/\s+/).at(-1) ?? '';
      at = end;
      skipSpace();
    }
    const name = /^\w+/.exec(blanked.slice(at, at + 200))?.[0];
    if (name === undefined) continue;
    at += name.length;
    if (blanked[at] === '[') at = matchBracket(blanked, at);
    if (blanked[at] !== '(') continue;
    at = matchBracket(blanked, at);
    if (at < 0) continue;
    const resultStart = at;
    // 结果类型里的 interface{…}、struct{…} 也有花括号，不是函数体
    while (at < blanked.length && blanked[at] !== '{') {
      if (blanked[at] === '(') {
        at = matchBracket(blanked, at);
        if (at < 0) break;
        continue;
      }
      const inlineType = /^(?:interface|struct)\s*\{/.exec(blanked.slice(at, at + 40));
      if (inlineType !== null && !/\w/.test(blanked[at - 1] ?? '')) {
        at = matchBracket(blanked, at + inlineType[0].length - 1);
        if (at < 0) break;
        continue;
      }
      at += 1;
    }
    if (at < 0 || blanked[at] !== '{') continue;
    const end = matchBracket(blanked, at);
    if (end < 0) continue;
    found.push({
      name: receiver === '' ? name : `${receiver}.${name}`,
      insertAt: at + 1,
      text: source.slice(match.index, end),
      stub: goStub(blanked.slice(resultStart, at)),
    });
    header.lastIndex = end;
  }
  return found;
}

// ---------- Rust ----------

function rustDefault(type: string): string | undefined {
  const plain = type.trim();
  if (plain === '' || plain === '()') return '()';
  if (plain === 'bool') return 'false';
  if (/^[iu](?:8|16|32|64|128|size)$/.test(plain)) return '0';
  if (/^f(?:32|64)$/.test(plain)) return '0.0';
  if (plain === 'String') return 'String::new()';
  if (/^Option\s*</.test(plain)) return 'None';
  if (/^Vec\s*</.test(plain)) return 'Vec::new()';
  const result = /^(?:[\w:]+::)?Result\s*<(.*)>$/s.exec(plain);
  if (result !== null) {
    const ok = rustDefault(splitTopLevel(result[1]!, true)[0] ?? '');
    return ok === undefined ? undefined : `Ok(${ok})`;
  }
  return undefined;
}

function findRust(source: string, blanked: string): FunctionBody[] {
  const found: FunctionBody[] = [];
  const header = /\bfn\s+(\w+)/g;
  for (let match = header.exec(blanked); match !== null; match = header.exec(blanked)) {
    let at = blanked.indexOf('(', match.index);
    if (at < 0) break;
    at = matchBracket(blanked, at);
    if (at < 0) break;
    // 没有函数体的声明（trait 方法、extern）以分号结束
    let end = at;
    while (end < blanked.length && blanked[end] !== '{' && blanked[end] !== ';') {
      if (blanked[end] === '(' || blanked[end] === '[') {
        const close = matchBracket(blanked, end);
        if (close < 0) break;
        end = close;
      } else {
        end += 1;
      }
    }
    if (blanked[end] !== '{') continue;
    const bodyEnd = matchBracket(blanked, end);
    if (bodyEnd < 0) continue;
    const type = /->\s*(.*?)(?:\bwhere\b.*)?$/s.exec(blanked.slice(at, end).trim())?.[1] ?? '';
    const value = rustDefault(type);
    found.push({
      name: match[1]!,
      insertAt: end + 1,
      text: source.slice(match.index, bodyEnd),
      // 类型没有现成的默认值时直接 panic：类型检查放行，判题里相当于没实现
      stub: ` if true { ${value === undefined ? 'panic!("空实现")' : `return ${value};`} }`,
    });
    header.lastIndex = bodyEnd;
  }
  return found;
}

export function findFunctions(source: string, language: CLikeLanguage): FunctionBody[] {
  const blanked = blankLiterals(source, language);
  switch (language) {
    case 'java':
      return findJava(source, blanked);
    case 'go':
      return findGo(source, blanked);
    case 'rust':
      return findRust(source, blanked);
  }
}
