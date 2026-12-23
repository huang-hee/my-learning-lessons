// #region convert
import { safeHref } from '../../platform/markdown-check.ts';
import type { Piece } from './types.ts';

const dropped = 'script, style, template, noscript, title, iframe, object, svg';
const structure = 'a[href], h1, h2, h3, h4, h5, h6, li, table, blockquote, pre';

const newline: Piece = { text: '\n' };

const splitLines = (text: string): Piece[] =>
  text
    .split(/(\n)/)
    .filter(Boolean)
    .map((part) => ({ text: part }));

/** 从代码编辑器复制的内容没有 <pre>，只有等宽字体。换行和缩进要留着，当成一个代码块 */
const isCode = ({ children }: Element) =>
  children.length > 0 &&
  [...children].every((element) =>
    /font-family:[^;]*mono|white-space: ?pre(;|$)/i.test(element.getAttribute('style') ?? ''),
  );

/** 把网页内容切成一段段。链接、行首的记号、代码块有自己的 kind，其余都是文字 */
export function htmlToPieces(html: string, plain: string): Piece[] {
  // DOMParser 造出来的文档没有窗口：脚本不运行，图片不加载，事件属性不生效
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  body.querySelectorAll(dropped).forEach((element) => element.remove());
  if (plain.includes('\n') && isCode(body)) return [{ kind: 'code', text: plain.trimEnd() }];
  // 有的来源只给 HTML，这时没有结构也要取出文字
  if (plain && !body.querySelector(structure)) return splitLines(plain);
  return tidy(inside(body));
}

// #endregion convert

// #region tidy
/** 去掉行首、行尾的空格和多余的空行 */
function tidy(pieces: Piece[]): Piece[] {
  const tidied: Piece[] = [];
  for (const piece of pieces) {
    const last = tidied.at(-1);
    const lineStart = !last || last.text === '\n' || last.kind === 'mark';
    if (piece.text === '\n') {
      // 记号后面不换行，空行最多留一行
      if (!last || last.kind === 'mark' || tidied.slice(-2).every(({ text }) => text === '\n'))
        continue;
      if (!last.kind) tidied[tidied.length - 1] = { ...last, text: last.text.trimEnd() };
    }
    const text =
      lineStart && !piece.kind && piece.text !== '\n' ? piece.text.trimStart() : piece.text;
    if (text) tidied.push({ ...piece, text });
  }
  while (tidied.at(-1)?.text.trim() === '') tidied.pop();
  return tidied;
}
// #endregion tidy

// #region write
const inside = (element: Element) => [...element.childNodes].flatMap(write);

function write(node: Node): Piece[] {
  if (node.nodeType === Node.TEXT_NODE)
    return [{ text: (node.textContent ?? '').replace(/\s+/g, ' ') }];
  if (!(node instanceof Element)) return [];
  const rule = Object.hasOwn(rules, node.localName) ? rules[node.localName] : undefined;
  return rule ? rule(node) : inside(node);
}

/** 只能占一行的内容：换行变成空格，里面的记号和代码当普通文字 */
const oneLine = (pieces: Piece[]) =>
  pieces.map((piece) =>
    piece.kind === 'link' ? piece : { text: piece.text.replace(/\s+/g, ' ') },
  );

const block = (element: Element) => [newline, ...inside(element), newline];
const heading = (element: Element): Piece[] => [
  newline,
  { kind: 'mark', text: `${'#'.repeat(Number(element.localName[1]))} ` },
  ...oneLine(inside(element)),
  newline,
];

// #endregion write

// #region careful
function writeItem(element: Element): Piece[] {
  const list = element.parentElement;
  const order = list?.localName === 'ol' ? `${[...list.children].indexOf(element) + 1}.` : '-';
  let depth = 0;
  for (let outer = list?.closest('li'); outer; outer = outer.parentElement?.closest('li')) depth++;
  return [
    newline,
    { kind: 'mark', text: `${'  '.repeat(depth)}${order} ` },
    // 里面的列表另起一行，其余内容都写在这一行
    ...[...element.childNodes].flatMap((node) =>
      /^[uo]l$/.test(node.nodeName.toLowerCase()) ? write(node) : oneLine(write(node)),
    ),
  ];
}

function writeQuote(element: Element): Piece[] {
  const mark: Piece = { kind: 'mark', text: '> ' };
  const lines = tidy(inside(element))
    .flatMap((piece) => (piece.kind === 'link' ? piece : splitLines(piece.text)))
    .flatMap((piece) => (piece.text === '\n' ? [newline, mark] : piece));
  return [newline, mark, ...lines, newline];
}

function writeLink(element: Element): Piece[] {
  const words = oneLine(inside(element)).map((piece) => piece.text);
  const text = words.join('').replace(/\s+/g, ' ');
  const href = safeHref(element.getAttribute('href') ?? '');
  return [href && text.trim() ? { kind: 'link', text: text.trim(), href } : { text }];
}

// #endregion careful

// #region rules
/** 白名单：没有列出的标签只留下里面的文字，属性一律不看 */
const rules: Record<string, (element: Element) => Piece[]> = {
  br: () => [newline],
  p: block,
  div: block,
  ul: block,
  ol: block,
  table: block,
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  h5: heading,
  h6: heading,
  li: writeItem,
  tr: (element) => [
    newline,
    ...[...element.children].flatMap((cell, index) => [
      ...(index > 0 ? [{ text: ' | ' }] : []),
      ...oneLine(inside(cell)),
    ]),
  ],
  blockquote: writeQuote,
  pre: (element) => [newline, { kind: 'code', text: element.textContent.trimEnd() }, newline],
  a: writeLink,
};
// #endregion rules
