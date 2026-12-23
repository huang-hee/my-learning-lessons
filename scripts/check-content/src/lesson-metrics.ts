import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { sliceSource } from '../../../site/plugins/remark-lesson-code.ts';
import { metaValue } from './markdown.ts';
import { attributeValue, childrenOf, isJsx, parseMdx } from './mdx.ts';

/** 「动手写」里的一步：一个以「第 N 步」或编号开头的三级标题，加上它下面的正文 */
export interface StepText {
  title: string;
  /** 课文在这一步写到的满足条数：「满足 3 条」「3/8 条」「7 条中满足 3 条」都算 */
  counts: number[];
}

/** 课文里引用源文件的代码块 */
export interface CodeReference {
  line: number;
  file: string;
  /** 截取后的行数；取不到时为 undefined，原因在 problem 里 */
  lines: number | undefined;
  /** 文件、区域不存在或行号越界的说明 */
  problem?: string;
}

/** 一篇课文里能数出来的内容，用来判断是不是只有骨架 */
export interface LessonMetrics {
  /** 出现过的二级标题 */
  sections: string[];
  /** 正文汉字数：不算代码块、自测题、图注；「规格」「契约测试说明」单独计 */
  bodyChars: number;
  /** 「规格」「契约测试说明」的汉字数 */
  specChars: number;
  /** 「原理」一节的汉字数 */
  principleChars: number;
  /** 「原理」下的三级标题数 */
  principleSections: number;
  /** 配图名（Figure 的 name），按出现顺序，去重 */
  figures: string[];
  principleFigures: number;
  /** 讲解用的例子：「动手写」以外引用的源码，加上全文的运行输出 */
  examples: number;
  quizzes: number;
  /** 「常见错误」的条数 */
  mistakes: number;
  /** 「常见错误」各条的标题；没有标题的写法（普通列表）取不到 */
  mistakeTitles: string[];
  steps: StepText[];
  /** 「动手写」里汇总各步条数的表格（表头写着满足、通过或条数）中的数字 */
  tableNumbers: number[];
  code: CodeReference[];
}

interface MdNode {
  type: string;
  depth?: number;
  value?: string;
  lang?: string | null;
  meta?: string | null;
  position?: { start?: { line?: number } };
}

const SPEC_SECTIONS = new Set(['规格', '契约测试说明']);
/** 「动手写」的步骤标题：第 1 步、步骤 1、1. …… */
const STEP_TITLE = /^(?:第\s*)?(?:步骤\s*)?[0-9一二三四五六七八九十]+(?:\s*步|[.、：:\s])/;

export function hanCount(text: string): number {
  return text.match(/\p{Script=Han}/gu)?.length ?? 0;
}

/** 节点里读者看得到的正文：文字和行内代码，不含代码块、组件属性 */
function proseOf(node: unknown): string {
  const { type, value } = node as MdNode;
  if (type === 'code' || type === 'mdxjsEsm') return '';
  if (type === 'text' || type === 'inlineCode') return value ?? '';
  return childrenOf(node).map(proseOf).join('');
}

function walk(node: unknown, visit: (node: unknown) => void): void {
  visit(node);
  for (const child of childrenOf(node)) walk(child, visit);
}

/** 正文加上组件的字符串属性：有的课把「应满足 5 / 8」写在 Command 的 title 里 */
function textWithAttributes(node: unknown): string {
  const parts = [proseOf(node)];
  walk(node, (inner) => {
    if (!isJsx(inner)) return;
    for (const { value } of inner.attributes ?? [])
      if (typeof value === 'string') parts.push(value);
  });
  return parts.join('\n');
}

/** 表格的各行（第一行是表头，去掉分隔行）。解析器没开 GFM，表格读出来是以 | 开头的普通段落 */
function tableRows(prose: string): string[] {
  const lines = prose.split('\n').map((line) => line.trim());
  if (lines.length < 3 || !lines.every((line) => line.startsWith('|'))) return [];
  return lines.filter((line) => !/^[|\s:-]+$/.test(line));
}

function requirementCounts(text: string): number[] {
  const pattern = /(\d+)\s*(?:\/\s*\d+)?\s*条|(\d+)\s*\/\s*\d+/g;
  return [...text.matchAll(pattern)].map((match) => Number(match[1] ?? match[2]));
}

function lineOf(node: unknown): number {
  return (node as MdNode).position?.start?.line ?? 0;
}

function readReference(
  textFile: string,
  meta: string,
  file: string,
): Pick<CodeReference, 'lines' | 'problem'> {
  const path = resolve(dirname(textFile), file);
  if (!existsSync(path)) return { lines: undefined, problem: `${file}：文件不存在` };
  try {
    const region = metaValue(meta, 'region');
    const lines = metaValue(meta, 'lines');
    const code = sliceSource(readFileSync(path, 'utf8'), {
      file,
      ...(region === undefined ? {} : { region }),
      ...(lines === undefined ? {} : { lines }),
    });
    return { lines: code.split('\n').length };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { lines: undefined, problem: reason.replace(/^\[[\w-]+\] /, '') };
  }
}

/** 读出一篇课文的指标。课文语法有错时抛出，由调用方报成检查问题。 */
export function measureLesson(source: string, textFile: string): LessonMetrics {
  const metrics: LessonMetrics = {
    sections: [],
    bodyChars: 0,
    specChars: 0,
    principleChars: 0,
    principleSections: 0,
    figures: [],
    principleFigures: 0,
    examples: 0,
    quizzes: 0,
    mistakes: 0,
    mistakeTitles: [],
    steps: [],
    tableNumbers: [],
    code: [],
  };
  // 「常见错误」有几种写法：Callout、三级标题、列表、加粗开头的段落、表格。各数各的，取最多的一种
  const mistakes = { callout: 0, heading: 0, item: 0, strong: 0, row: 0 };
  let section = '';

  for (const node of parseMdx(source).children as unknown[]) {
    const { type, depth } = node as MdNode;
    if (type === 'heading' && depth === 2) {
      section = proseOf(node).trim();
      metrics.sections.push(section);
      continue;
    }

    const prose = proseOf(node);
    const chars = hanCount(prose);
    if (SPEC_SECTIONS.has(section)) metrics.specChars += chars;
    else metrics.bodyChars += chars;
    if (section === '原理') metrics.principleChars += chars;

    if (type === 'heading' && depth === 3) {
      const title = prose.trim();
      if (section === '原理') metrics.principleSections += 1;
      if (section === '动手写' && STEP_TITLE.test(title)) {
        metrics.steps.push({ title, counts: requirementCounts(title) });
      } else if (section === '动手写' && metrics.steps.length > 0) {
        // 「看效果」这类小节不属于前一步
        section = '动手写（其他）';
      }
      if (section === '常见错误') {
        mistakes.heading += 1;
        metrics.mistakeTitles.push(title);
      }
    } else if (section === '动手写') {
      const step = metrics.steps.at(-1);
      step?.counts.push(...requirementCounts(textWithAttributes(node)));
    }
    const rows = tableRows(prose);
    if (section.startsWith('动手写') && /满足|通过|条数/.test(rows[0] ?? '')) {
      const cells = rows.slice(1).flatMap((row) => row.match(/\d+/g) ?? []);
      metrics.tableNumbers.push(...cells.map(Number));
    }

    if (section === '常见错误') {
      if (type === 'list') {
        for (const item of childrenOf(node)) {
          mistakes.item += 1;
          addStrongTitle(childrenOf(item)[0], metrics.mistakeTitles);
        }
      }
      if (type === 'paragraph' && addStrongTitle(node, metrics.mistakeTitles)) mistakes.strong += 1;
      mistakes.row += Math.max(0, rows.length - 1);
    }

    walk(node, (inner) => {
      if (isJsx(inner)) {
        if (inner.name === 'Quiz') metrics.quizzes += 1;
        if (inner.name === 'Figure') {
          const name = attributeValue(inner, 'name');
          if (typeof name === 'string' && !metrics.figures.includes(name)) {
            metrics.figures.push(name);
          }
          if (section === '原理') metrics.principleFigures += 1;
        }
        if (inner.name === 'Callout' && section === '常见错误') {
          mistakes.callout += 1;
          const title = attributeValue(inner, 'title');
          if (typeof title === 'string') metrics.mistakeTitles.push(title);
        }
        return;
      }
      const code = inner as MdNode;
      if (code.type !== 'code') return;
      const meta = code.meta ?? '';
      const file = metaValue(meta, 'file');
      if (file !== undefined) {
        metrics.code.push({ line: lineOf(inner), file, ...readReference(textFile, meta, file) });
        if (!section.startsWith('动手写')) metrics.examples += 1;
      } else if (/输出/.test(metaValue(meta, 'title') ?? '')) {
        metrics.examples += 1;
      }
    });
  }
  metrics.mistakes = Math.max(...Object.values(mistakes));
  return metrics;
}

/** 段落以加粗文字开头时，把它当作这一条的标题记下来 */
function addStrongTitle(paragraph: unknown, titles: string[]): boolean {
  const first = childrenOf(paragraph)[0];
  if ((first as MdNode | undefined)?.type !== 'strong') return false;
  titles.push(proseOf(first).replace(/[。：:]\s*$/, ''));
  return true;
}
