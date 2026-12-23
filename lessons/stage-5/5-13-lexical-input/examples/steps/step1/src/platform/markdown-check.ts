// 平台层：一段 Markdown 显示出来会有哪些能点、能加载的东西。发送之前、显示之前都可以用它核对。
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

// #region href
const protocols = ['https:', 'http:', 'mailto:'];

/** 可以放进消息里的地址，写法统一成浏览器解析之后的样子。javascript:、data: 和相对地址返回 null */
export function safeHref(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const { protocol, href } = new URL(url);
  if (!protocols.includes(protocol)) return null;
  // 这几个字符在 Markdown 里有别的意思，编码之后还是同一个地址：不然 ) 会提前结束链接
  return href.replace(/[()<>\\` ]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
}
// #endregion href

// #region check
/** react-markdown 显示消息时用的就是这个解析器，两边的理解不会不一样 */
const parser = unified().use(remarkParse).use(remarkGfm);

/** 只有排版和文字的节点。不在里面的都要交代：链接、图片、原始 HTML、引用式链接、脚注 */
const plain = new Set(
  `root paragraph text heading list listItem blockquote code inlineCode break thematicBreak
  emphasis strong delete table tableRow tableCell`.split(/\s+/),
);

export interface ActiveNode {
  type: string;
  url?: string;
  children?: ActiveNode[];
}

/** 按出现的顺序，列出排版和文字以外的节点 */
export function findActiveNodes(markdown: string): ActiveNode[] {
  const visit = (node: ActiveNode): ActiveNode[] => [
    ...(plain.has(node.type) ? [] : [node]),
    ...(node.children ?? []).flatMap(visit),
  ];
  return visit(parser.parse(markdown));
}
// #endregion check
