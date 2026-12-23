// #region literal
import { $getRoot, $isElementNode } from 'lexical';
import { findActiveNodes } from '../../platform/markdown-check.ts';
import { $toPiece, linkHref } from './structure.ts';
import type { Piece } from './types.ts';

/** 像网址、邮箱的文字。解析器先去掉反斜杠再找裸链接，加反斜杠挡不住，要写成行内代码 */
const bareLink =
  /((?:(?:https?|ftp):\/\/|www\.)(?:[!-_a-~]*[\w/])?|(?<![-+.\w@])@*[-+.\w]+@[-+.\w@]*\.[-\w]+)/gi;

/** 链接只能来自链接节点。文字里的网址原样显示，但不能点 */
const writeText = (text: string, escape: (text: string) => string) =>
  text
    .split(bareLink)
    .map((part, index) => (index % 2 ? `\`${part}\`` : escape(part)))
    .join('');

const entities: Record<string, string> = { '<': '&lt;', '&': '&amp;' };

/** 文字里的记号只是字。& 只在会拼成实体时才改，_ 夹在字母、数字或汉字中间时没有别的意思 */
const escapeInline = (text: string) =>
  text
    .replace(/<|&(?=#?\w+;)/g, (char) => entities[char]!)
    .replace(/[\\[\]`*~]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\$&');

/** 在行首才有意思的记号：标题、列表、引用、分隔线、表格 */
const escapeStart = (line: string) =>
  line
    .replace(/^(\s*)(>|[-+=:|#](?![\p{L}\p{N}]))/u, '$1\\$2')
    .replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, '$1\\$2');

/** 每个标点都加反斜杠 */
const escapeAll = (text: string) => text.replace(/[!-/:-@[-`{-~]/g, '\\$&');

/** 段落开头的空白写成实体，不然缩进四格就是代码块 */
const keepIndent = (text: string) =>
  text.replace(
    /(\n[ \t]*\n)([ \t])(?=[ \t]*[^ \t\n])/g,
    (_, blank: string, space: string) => `${blank}&#${space.charCodeAt(0)};`,
  );
// #endregion literal

// #region line
/** 一行里的内容。相邻的文字先接成一段再转义，不然两段各有半个记号，接起来就成了一个 */
function writeInline(line: Piece[]): string {
  let written = '';
  let text = '';
  const flush = () => {
    const escaped = writeText(text, escapeInline);
    written += written ? escaped : escapeStart(escaped);
    text = '';
  };
  for (const piece of line) {
    const href = linkHref(piece);
    if (href === null) {
      text += piece.text;
      continue;
    }
    flush();
    // 感叹号后面紧跟着链接，会变成一张自动加载的图片
    if (written.endsWith('!')) written = `${written.slice(0, -1)}\\!`;
    // 有的 Markdown 库会去掉链接文字里 \[ 的反斜杠，再解析一遍，所以换成全角的
    const label = piece.text.replace(/\s+/g, ' ').replaceAll('[', '［').replaceAll(']', '］');
    written += `[${escapeInline(label.trim())}](${href.replace(/&(?=#?\w+;)/g, '&amp;')})`;
  }
  flush();
  return written;
}
// #endregion line

// #region split
/** 按换行切成一行行。链接不切开；代码块不管插在哪里，都自己占一行 */
function toLines(pieces: Piece[]): Piece[][] {
  const lines: Piece[][] = [[]];
  for (const piece of pieces) {
    if (piece.kind === 'code') {
      lines.push([piece], []);
      continue;
    }
    const parts = piece.kind === 'link' ? [piece.text] : piece.text.split(/\r\n?|\n/);
    parts.forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (text) lines.at(-1)!.push({ ...piece, text });
    });
  }
  return lines;
}

/** 围栏比代码里最长的一串反引号还长，才不会提前结束 */
function writeCode(code: string): string {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${code}\n${fence}`;
}
// #endregion split

// #region block
const markPattern = /^( *)(#{1,6}|-|\d{1,9}\.|>) $/;

/** 每一行是什么、写成什么样。widths 是正在写的列表里，每一层记号占几格 */
function writeLines(lines: Piece[][]): { type: string; text: string }[] {
  let widths: number[] = [];
  return lines.map((line) => {
    const [first, ...rest] = line;
    const parents = widths;
    widths = [];
    if (first?.kind === 'code') return { type: 'code', text: writeCode(first.text) };
    // 记号只有在行首才算数，前面插进了字，它就只是字
    const mark = first?.kind === 'mark' ? markPattern.exec(first.text) : null;
    const content = writeInline(mark ? rest : line);
    if (!mark || !content.trim()) return { type: 'text', text: content };
    const [, indent = '', sign = ''] = mark;
    const text = `${sign} ${content.trim()}`;
    if (sign === '>') return { type: 'quote', text };
    if (sign.startsWith('#')) return { type: 'heading', text };
    // 上一层可能已经被删掉了。缩进比现有的层数多，会变成代码块
    const outer = parents.slice(0, indent.length / 2);
    widths = [...outer, sign.length + 1];
    return { type: 'list', text: ' '.repeat(outer.reduce((sum, width) => sum + width, 0)) + text };
  });
}
// #endregion block

// #region document
/** 文字里的换行写成硬换行。普通换行显示出来只是一个空格 */
const keepBreaks = (text: string) =>
  text.replace(/([^ \t\n][ \t]*)\n(?=[ \t]*[^ \t\n])/g, '$1\\\n');

export function toMarkdown(pieces: Piece[]): string {
  const blocks: { type: string; text: string }[] = [];
  for (const { type, text } of writeLines(toLines(pieces))) {
    const last = blocks.at(-1);
    // 相邻的文字、列表、引用各自接在一起，标题和代码块每个单独算
    const joined = last?.type === type && type !== 'heading' && type !== 'code';
    if (joined) last.text += `\n${text}`;
    else blocks.push({ type, text });
  }
  return (
    blocks
      .map(({ type, text }) => {
        if (type === 'text') return keepBreaks(keepIndent(text.trim()));
        return type === 'quote' ? keepBreaks(text) : text;
      })
      .filter(Boolean)
      // 块和块之间空一行：代码围栏、列表、引用都不会和旁边的文字连在一起
      .join('\n\n')
  );
}
// #endregion document

// #region plain
/** 不带任何记号的文字，链接写成「文字（地址）」，代码块前后各自换行 */
export function toPlain(pieces: Piece[]): string {
  let written = '';
  let afterCode = false;
  for (const piece of pieces) {
    const isCode = piece.kind === 'code';
    const joined = written && !written.endsWith('\n') && !piece.text.startsWith('\n');
    if (joined && (isCode || afterCode)) written += '\n';
    const href = linkHref(piece);
    written += href ? `${piece.text}（${href}）` : piece.text;
    afterCode = isCode;
  }
  return written;
}
// #endregion plain

// #region compose
export interface Composed {
  text: string;
  /** 解析结果和输入框里的内容对不上，整条改成了没有结构的纯文字 */
  downgraded: boolean;
}

/** 写成 Markdown，再按显示时的解析结果核对：解析出的链接要和链接节点一一对应，别的什么都不能多 */
export function compose(pieces: Piece[]): Composed {
  const text = toMarkdown(pieces);
  const links = pieces.flatMap((piece) => linkHref(piece) ?? []);
  const nodes = findActiveNodes(text);
  const matched =
    nodes.length === links.length &&
    nodes.every(({ type, url }, index) => type === 'link' && url === links[index]);
  if (matched) return { text, downgraded: false };
  const plain = toPlain(pieces).trim();
  const escaped = writeText(plain, escapeAll);
  // 降级之后也要核对。还有能点的东西，就整条放进代码块，里面的字一定不生效
  const inert = findActiveNodes(escaped).length === 0;
  return { text: inert ? escaped : writeCode(plain), downgraded: true };
}

export function $compose(): Composed {
  const lines = $getRoot().getChildren().filter($isElementNode);
  return compose(
    lines.flatMap((line, index) => [
      ...(index > 0 ? [{ text: '\n\n' }] : []),
      ...line.getChildren().flatMap((node) => $toPiece(node) ?? []),
    ]),
  );
}
// #endregion compose
