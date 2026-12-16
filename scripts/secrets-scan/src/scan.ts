import { createHash } from 'node:crypto';
import {
  GENERIC_QUOTED,
  GENERIC_UNQUOTED,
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
      isKey: /^\s*[:=]/.test(text.slice(end)),
    });
  }
  return literals;
}

/** 名字和引号里的值：值前面 40 个字符以内、离它最近的那个带密钥词的名字说了算。 */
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
    const window = masked.slice(Math.max(0, literal.start - 40), literal.start);
    const names = [...window.matchAll(/[A-Za-z_][\w-]*/g)].map((match) => match[0]).reverse();
    const name = names.find((candidate) => nameParts(candidate).some((part) => isSecretName(part)));
    if (name === undefined || !isSecretName(name)) continue;
    const password = isPasswordName(name);
    // 'model.firstToken' 这类带点、全是字母的代码名字不是值
    if (!password && /^[A-Za-z_$]+(?:\.[A-Za-z_$]+)+$/.test(literal.content)) continue;
    if (looksLikeSecretValue(literal.content, password)) return literal.content;
  }
  return undefined;
}

/** YAML、.env、TOML 里没加引号的 `名字: 值`、`名字=值`。 */
function findUnquotedSecret(text: string): string | undefined {
  const pattern = /(?:^|[\s{,;(])(["']?)([A-Za-z_][\w.-]*)\1\s*[:=]\s*([^\s"'`#,;{}()[\]]+)/g;
  for (const match of text.matchAll(pattern)) {
    const name = match[2]!;
    const value = match[3]!;
    if (!isSecretName(name)) continue;
    // 代码里的变量引用（如 process.env.KEY）不是值
    if (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(value)) continue;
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

export function scanText(
  text: string,
  location: string,
  firstLine = 1,
  options: ScanOptions = {},
): Finding[] {
  const findings: Finding[] = [];
  const lines = text.split(/\r?\n/);
  const record = (index: number, hit: { rule: SecretRule; secret: string }) => {
    if (findings.some((finding) => finding.line === firstLine + index)) return;
    findings.push({
      location,
      line: firstLine + index,
      rule: hit.rule,
      preview: mask(hit.secret),
      fingerprint: fingerprint(hit.secret),
    });
  };
  lines.forEach((content, index) => {
    const hit = scanLine(content, options);
    if (hit !== undefined) record(index, hit);
    const next = lines[index + 1];
    if (next !== undefined && continuesOnNextLine(content) && !next.includes(ALLOW_MARKER)) {
      // YAML 的块标量标记 | 和 > 不是值的一部分
      const joined = `${content.replace(/[|>]\s*$/, '')} ${next.trim()}`;
      const folded = scanLine(joined, options);
      if (folded !== undefined) record(index + 1, folded);
    }
  });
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
