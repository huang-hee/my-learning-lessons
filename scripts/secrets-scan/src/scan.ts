import { createHash } from 'node:crypto';
import {
  GENERIC_QUOTED,
  GENERIC_UNQUOTED,
  isCodeName,
  isPasswordName,
  isSecretName,
  looksLikeSecretValue,
  nameParts,
  PATTERN_RULES,
  type SecretRule,
} from './rules.ts';

export interface Finding {
  /** 文件路径；提交记录里的发现带上提交号，如 `a1b2c3d4e5f6:src/config.ts` */
  location: string;
  line: number;
  rule: SecretRule;
  /** 遮盖后的片段，只露出开头几位，输出里不再泄露一次 */
  preview: string;
  /** 值的 SHA-256 前 16 位：放行清单靠它认出是哪一个值，又不用把值本身写进仓库 */
  fingerprint: string;
}

/** 确实需要保留的示例值（如测试里故意构造的假密钥）在同一行写上这个标记。 */
export const ALLOW_MARKER = 'secrets-scan: allow';

export function mask(secret: string): string {
  const visible = Math.min(6, Math.floor(secret.length / 4));
  return `${secret.slice(0, visible)}${'*'.repeat(Math.max(4, secret.length - visible))}`;
}

export function fingerprint(secret: string): string {
  return createHash('sha256').update(secret).digest('hex').slice(0, 16);
}

export interface ScanOptions {
  /** Markdown 里的反引号是行内代码，不是字符串的引号 */
  markdown?: boolean;
  /** JSON 字符串里可能嵌着多行代码（如 cases.json）：按里面的 \n 拆开，逐行判断，也逐行放行 */
  json?: boolean;
}

interface Literal {
  start: number;
  end: number;
  content: string;
  /** 后面紧跟 `:` 或 `=`，是 JSON、YAML 的键名，不是值 */
  isKey: boolean;
}

function findLiterals(text: string, quotes: string): Literal[] {
  const literals: Literal[] = [];
  const pattern = new RegExp(`([${quotes}])([^\\n]*?)\\1`, 'g');
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    const end = start + match[0].length;
    literals.push({
      start,
      end,
      content: match[2]!,
      // 比较的右边和三元的第一个分支后面也可能是冒号，如 if key == "…": 和 x ? "…" : y
      isKey: /^\s*[:=]/.test(text.slice(end)) && !/(?:[=!]=|\?)\s*$/.test(text.slice(0, start)),
    });
  }
  return literals;
}

/** 赋值（`=`、`:=`、`+=` 等）、`:`、取默认值（`??`、`||`）和相等比较。`::` 和 `=>` 单独处理。 */
const OPERATOR = /=>|::|[=!]==?|\?\?=?|\|\|=?|[:+?]?=|:/g;

/** 紧挨在运算符左边的标识符，成员链取最后一段。隔着调用、下标或别的括号时没有直接操作数，返回 undefined。 */
function leftOperand(before: string): string | undefined {
  // 名字后面可以带可选标记 ?、! 和 C 的数组维度 []
  const direct = /([A-Za-z_$][\w$-]*)\s*(?:\[\d*\])?[?!]?\s*$/.exec(before)?.[1];
  if (direct !== undefined && hasSecretWord(direct)) return direct;
  // Go 的 var 名字 类型 = 值：名字和等号之间还有类型
  return /\b(?:var|const)\s+([A-Za-z_]\w*)\s+[\w.*[\]]+\s*$/.exec(before)?.[1] ?? direct;
}

/** 运算符右边的表达式有没有延伸到值这里：中间没有收掉外层括号，也没有用逗号、分号隔开别的内容。 */
function reachesValue(between: string): boolean {
  let depth = 0;
  for (const [index, char] of Array.from(between).entries()) {
    if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) depth -= 1;
    // 逗号后面全是空白的，是并列的几个值，如 user, password = "…", "…"
    else if (depth === 0 && char === ',' && !/^[\s,]*$/.test(between.slice(index))) return false;
    else if (depth === 0 && char === ';') return false;
    if (depth < 0) return false;
  }
  return true;
}

/**
 * 值归哪个名字：从值往左找运算符，第一个带密钥词的直接操作数说了算。
 * 只是同一行里出现过带密钥词的名字不算，如 build(key.run_id).status !== '…' 比较的是 status。
 */
function nameOf(before: string, source: string): string | undefined {
  // 名字和值之间没有别的东西：SQL 的 PASSWORD '…'、Dockerfile 的 ENV API_KEY "…"，
  // 以及用方法赋值的 builder.password("…")、setApiKey('…')
  const adjacent = /([A-Za-z_][\w-]*)(?:\s+|\s*\(\s*)$/.exec(before)?.[1];
  if (adjacent !== undefined && hasSecretWord(adjacent)) return adjacent;

  const windowStart = Math.max(0, before.length - 40);
  const operators = [...before.matchAll(OPERATOR)].filter(({ index }) => index >= windowStart);
  for (const match of operators.reverse()) {
    const operator = match[0];
    const between = before.slice(match.index + operator.length);
    if (operator === '::') continue;
    // 箭头函数的参数不是名字；Ruby、PHP 的 'api_key' => '…' 才是
    if (operator === '=>' && !/["']\s*$/.test(source.slice(0, match.index))) continue;
    const name = leftOperand(before.slice(0, match.index));
    if (/^[=!]==?$/.test(operator)) {
      // 直接和值比较时只看比较的左边，不再往外找
      if (/^[\s(]*$/.test(between)) return name;
      continue;
    }
    if (name !== undefined && hasSecretWord(name) && reachesValue(between)) return name;
  }
  return undefined;
}

function hasSecretWord(name: string): boolean {
  return nameParts(name).some((part) => isSecretName(part));
}

/** 名字和引号里的值，名字怎么找见 nameOf。 */
function findQuotedSecret(text: string, quotes: string): string | undefined {
  const literals = findLiterals(text, quotes);
  // 把值的内容抹掉，只留下名字（包括带引号的键名），避免在别的字符串里找到「名字」
  let masked = text;
  for (const literal of literals) {
    const replacement = literal.isKey
      ? ` ${literal.content} `
      : ' '.repeat(literal.end - literal.start);
    masked = masked.slice(0, literal.start) + replacement + masked.slice(literal.end);
  }
  for (const literal of literals) {
    if (literal.isKey) continue;
    const name = nameOf(masked.slice(0, literal.start), text);
    if (name === undefined || !isSecretName(name)) continue;
    const password = isPasswordName(name);
    // 'model.firstToken' 这类带点、全是字母的代码名字不是值
    if (!password && /^[A-Za-z_$]+(?:\.[A-Za-z_$]+)+$/.test(literal.content)) continue;
    if (looksLikeSecretValue(literal.content, password)) return literal.content;
  }
  return undefined;
}

/**
 * 右边是代码表达式，不是值：成员访问和路径（process.env.KEY、std::str::from_utf8）、函数调用（loadKey(…)）。
 * 「编号.密钥」形式的 API Key 也是用点连起来的几段，但总有一段很长，或者长且混着字母和数字，又不是单词拼成的名字。
 * new、await 和类型参数不用单独判断：取到的值只有关键字本身，或者带着尖括号，都不像密钥。
 */
function isCodeExpression(value: string, next: string | undefined): boolean {
  if (next === '(' && /^[A-Za-z_$][\w$]*$/.test(value)) return isCodeName(value);
  if (!/^[A-Za-z_$][\w$]*(?:(?:::|\??\.|->)[A-Za-z_$][\w$]*)+$/.test(value)) return false;
  const looksRandom = (part: string) =>
    part.length >= 20 || (part.length >= 12 && /[A-Za-z]/.test(part) && /\d/.test(part));
  return value.split(/::|\??\.|->/).every((part) => !looksRandom(part) || isCodeName(part));
}

/** YAML、.env、TOML 里没加引号的 `名字: 值`、`名字=值`。 */
function findUnquotedSecret(text: string): string | undefined {
  const pattern = /(?:^|[\s{,;(])(["']?)([A-Za-z_][\w.-]*)\1\s*[:=]\s*([^\s"'`#,;{}()[\]]+)/g;
  for (const match of text.matchAll(pattern)) {
    const name = match[2]!;
    const value = match[3]!;
    if (!isSecretName(name)) continue;
    if (isCodeExpression(value, text[match.index + match[0].length])) continue;
    const password = isPasswordName(name);
    // 没有引号时，字母和数字都有才像随机值，避免把普通的单词当成密钥
    if (!password && !(/[A-Za-z]/.test(value) && /\d/.test(value))) continue;
    if (looksLikeSecretValue(value, password)) return value;
  }
  return undefined;
}

export function scanLine(
  text: string,
  options: ScanOptions = {},
): { rule: SecretRule; secret: string } | undefined {
  if (text.includes(ALLOW_MARKER)) return undefined;
  for (const rule of PATTERN_RULES) {
    // 同一行可能有多个候选（如先是占位符、后是真实值），逐个看，不只看第一个
    const global = new RegExp(rule.pattern.source, `${rule.pattern.flags.replace('g', '')}g`);
    for (const match of text.matchAll(global)) {
      const secret = match[rule.group ?? 0] ?? match[0];
      if (rule.accept === undefined || rule.accept(secret)) return { rule, secret };
    }
  }
  const quoted = findQuotedSecret(text, options.markdown === true ? `"'` : '"\'`');
  if (quoted !== undefined) return { rule: GENERIC_QUOTED, secret: quoted };
  const unquoted = findUnquotedSecret(text);
  if (unquoted !== undefined) return { rule: GENERIC_UNQUOTED, secret: unquoted };
  return undefined;
}

/**
 * 名字和值被折成两行（Prettier 折行、YAML 块标量、括号换行）时，名字那一行以 = : ( [ | > 结尾。
 * 这种行和下一行拼起来再看一次。
 */
function continuesOnNextLine(line: string): boolean {
  return /[=:([|>]\s*$/.test(line) && nameParts(line).some((part) => isSecretName(part));
}

/** 按 JSON 字符串里的换行转义拆开；`\\n` 是反斜杠加字母 n，不是换行。 */
function embeddedLines(line: string): string[] {
  return line.split(/(?<=(?<!\\)(?:\\\\)*)\\n/);
}

/** 一行 JSON 里带转义引号的字符串，还原成原文：转义引号里的值（如嵌着的代码、嵌着的 JSON）不还原认不出来。 */
function embeddedTexts(line: string): string[] {
  return [...line.matchAll(/"(?:[^"\\]|\\.)*"/g)].flatMap(([literal]) => {
    if (!literal.includes('\\"')) return [];
    try {
      return [String(JSON.parse(literal))];
    } catch {
      return [];
    }
  });
}

interface Match {
  rule: SecretRule;
  secret: string;
}

interface Hit {
  /** 第几行，从 0 开始 */
  index: number;
  hit: Match;
}

function hitsIn(lines: readonly string[], options: ScanOptions): Hit[] {
  const hits: Hit[] = [];
  lines.forEach((content, index) => {
    for (const part of options.json === true ? embeddedLines(content) : [content]) {
      const hit = scanLine(part, options);
      if (hit !== undefined) hits.push({ index, hit });
    }
    const next = lines[index + 1];
    if (next !== undefined && continuesOnNextLine(content) && !next.includes(ALLOW_MARKER)) {
      // YAML 的块标量标记 | 和 > 不是值的一部分
      const joined = `${content.replace(/[|>]\s*$/, '')} ${next.trim()}`;
      const folded = scanLine(joined, options);
      if (folded !== undefined) hits.push({ index: index + 1, hit: folded });
    }
  });
  return hits;
}

/** 还原转义引号之后再找一遍；还原出来的可能又是一段 JSON，逐层往里找。 */
function embeddedHits(line: string): Match[] {
  return embeddedTexts(line).flatMap((text) => {
    const lines = text.split(/\r?\n/);
    return [...hitsIn(lines, {}).map(({ hit }) => hit), ...lines.flatMap(embeddedHits)];
  });
}

export function scanText(
  text: string,
  location: string,
  firstLine = 1,
  options: ScanOptions = {},
): Finding[] {
  const findings: Finding[] = [];
  const lines = text.split(/\r?\n/);
  const record = (index: number, hit: Match) => {
    const finding: Finding = {
      location,
      line: firstLine + index,
      rule: hit.rule,
      preview: mask(hit.secret),
      fingerprint: fingerprint(hit.secret),
    };
    // JSON 的一行里可能嵌着几处不同的值，都要报，否则放行其中一处会盖住其余的
    const known = findings.some(
      ({ line, fingerprint: value }) =>
        line === finding.line && (options.json !== true || value === finding.fingerprint),
    );
    if (!known) findings.push(finding);
  };
  const hits = hitsIn(lines, options);
  if (options.json === true) {
    lines.forEach((content, index) => {
      hits.push(...embeddedHits(content).map((hit) => ({ index, hit })));
    });
    hits.sort((one, other) => one.index - other.index);
  }
  for (const { index, hit } of hits) record(index, hit);
  return findings;
}

/** 二进制文件不扫：前 8 KB 里出现 NUL 字节就当作二进制。带 BOM 的 UTF-16 文本除外，见 decodeText。 */
export function isBinary(content: Buffer): boolean {
  return decodeText(content) === undefined;
}

/** 把文件内容解码成文本；二进制文件返回 undefined。UTF-16 文本里到处是 NUL 字节，按 BOM 识别后再解码。 */
export function decodeText(content: Buffer): string | undefined {
  if (content[0] === 0xff && content[1] === 0xfe) return content.subarray(2).toString('utf16le');
  if (content[0] === 0xfe && content[1] === 0xff) {
    const body = content.subarray(2);
    const swapped = Buffer.from(body.subarray(0, body.length - (body.length % 2)));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  if (content.subarray(0, 8192).includes(0)) return undefined;
  return content.toString('utf8');
}
