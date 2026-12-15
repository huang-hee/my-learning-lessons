export interface CodeFence {
  /** 开头那一行的行号，从 1 开始 */
  line: number;
  lang: string;
  /** 语言之后的部分，如 `file="…" region="…"` */
  meta: string;
  body: string;
}

export interface Heading {
  line: number;
  depth: number;
  text: string;
}

export interface MarkdownOutline {
  fences: CodeFence[];
  headings: Heading[];
}

// 围栏前的缩进不限：MDX 里列表项、组件内容中的代码块常常缩进 4 格以上，漏掉就会漏报
// 引用块里的代码块前面带一个或几个 `>`，同样要识别
const QUOTE_PREFIX = String.raw`(?:\s*>)*\s*`;
const FENCE_OPEN = new RegExp(String.raw`^${QUOTE_PREFIX}(\`{3,}|~{3,})(.*)$`);
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
// 标题末尾的自定义锚点，如 `## 原理 {#how-it-works}`
const HEADING_ANCHOR = /\s*\{#[^}]*\}$/;

/**
 * 只取检查需要的结构：代码块和标题。
 * 代码块里的 # 不是标题；嵌套的代码块按 CommonMark 规则用围栏长度区分（外层用 4 个反引号）。
 * 与 CommonMark 不同的是不认缩进代码块：MDX 不支持它，缩进的围栏一律按代码块处理。
 */
export function scanMarkdown(source: string): MarkdownOutline {
  const lines = source.split(/\r?\n/);
  const fences: CodeFence[] = [];
  const headings: Heading[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const open = FENCE_OPEN.exec(line);
    if (open !== null) {
      const marker = open[1]!;
      const info = open[2]!.trim();
      // 反引号围栏的信息串里不能再有反引号，否则是行内代码
      if (!(marker.startsWith('`') && info.includes('`'))) {
        const close = new RegExp(
          `^${QUOTE_PREFIX}${marker[0] === '`' ? '`' : '~'}{${marker.length},}\\s*$`,
        );
        let end = index + 1;
        while (end < lines.length && !close.test(lines[end]!)) end += 1;
        const [lang = '', ...rest] = info.split(/\s+/);
        fences.push({
          line: index + 1,
          lang: lang.toLowerCase(),
          meta: rest.join(' '),
          body: lines.slice(index + 1, end).join('\n'),
        });
        index = end;
        continue;
      }
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      const text = heading[2]!.replace(HEADING_ANCHOR, '');
      headings.push({ line: index + 1, depth: heading[1]!.length, text });
    }
  }
  return { fences, headings };
}

/** 读取代码块 meta 里的属性值，如 `file="a.ts"` 里的 a.ts。 */
export function metaValue(meta: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)'|(\\S+))`).exec(meta);
  return match === null ? undefined : (match[1] ?? match[2] ?? match[3]);
}
