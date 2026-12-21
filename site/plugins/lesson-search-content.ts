import type { PageIndexInfo } from '@rspress/core';
import { remarkFileCodeBlock } from '@rspress/core';
import { createProcessor } from '@mdx-js/mdx';
import remarkGfm from 'remark-gfm';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';
import remarkLessonCode, {
  getMetaValue,
  type RemarkLessonCodeOptions,
} from './remark-lesson-code.ts';

const parser = createProcessor({ remarkPlugins: [remarkGfm] });

/** 代码块在索引构建时还没读取 file，沿用课文渲染的读取和截取方式。 */
export async function addLessonCodeToSearch(
  page: PageIndexInfo,
  options: RemarkLessonCodeOptions & { docDirectory: string },
): Promise<void> {
  const source = page._flattenContent;
  if (!source?.includes('file=')) return;
  const tree = parser.parse(source);
  await unified()
    .use(remarkFileCodeBlock, { filepath: page._filepath, docDirectory: options.docDirectory })
    .run(tree, { path: page._filepath });
  remarkLessonCode(options)(tree, { path: page._filepath });

  // 与框架目录一致，只把顶层 H2～H4 当作段落边界。
  const codeBySection = new Map<number, Set<string>>();
  let section = 0;
  for (const node of tree.children) {
    if (node.type === 'heading' && node.depth >= 2 && node.depth <= 4) section += 1;
    visit(node, 'code', (block) => {
      if (!getMetaValue(block.meta, 'file')) return;
      const code = codeBySection.get(section) ?? new Set<string>();
      code.add(block.value);
      codeBySection.set(section, code);
    });
  }
  if (!codeBySection.size) return;

  // 把源码接到对应小节的已有正文后，保留原文及其顺序，修正后续锚点的字符偏移。
  const parts: string[] = [];
  let start = 0;
  let added = 0;
  const boundaries = [...page.toc, undefined];
  for (const [index, heading] of boundaries.entries()) {
    const end = heading?.charIndex ?? page.content.length;
    if (end < start) continue;
    const text = page.content.slice(start, end);
    const snippets = [...(codeBySection.get(index) ?? [])].filter((code) => !text.includes(code));
    parts.push(text);
    if (snippets.length) {
      const separator = text && !text.endsWith('\n\n') ? '\n\n' : '';
      const addition = `${separator}${snippets.join('\n\n')}\n\n`;
      parts.push(addition);
      added += addition.length;
    }
    if (heading) heading.charIndex += added;
    start = end;
  }
  page.content = parts.join('');
}
