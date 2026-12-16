import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Curriculum, Lesson } from '@mll/curriculum';
import { readLessonJson } from '@mll/lesson-cli/lesson-json';
import { DOCS_DIR, LESSONS_DIR, listTexts } from '../lesson-files.ts';
import { attributeValue, childrenOf, isJsx, parseMdx } from '../mdx.ts';
import type { CheckIssue, CheckOutcome, ContentCheck } from '../types.ts';

/**
 * 课程先后：读者按编号顺序学，只有编号在前、或列进前置课程的课，才能写成「讲过」「学过」「演示过」
 * （docs/05「讲解深度」）。R 组是按需补的，主线课要把 R 组的课当成学过，必须列进前置课程。
 */

const ID = String.raw`(?:R|\d{1,2})\.\d{1,2}`;
/**
 * 「1.7 讲过」「1.7 里讲过」「1.7 中已经演示过」「1.3、1.4 学过」。
 * 编号和「过」之间只允许「里 / 中」和「已经、就、也」这类副词：
 * 「后面 1.7 会讲」「1.7 的对话页会用到」「1.7 没讲过」都不算。
 */
const REFERENCE = new RegExp(
  String.raw`(?<![\w.])(${ID}(?:\s*[、和与及]\s*${ID})*)(?!\d)\s*(?:里|中)?\s*(?:已经|就|也|都|曾经|曾|刚刚|刚)?\s*(?:讲|学|演示|见|用|写|做|实现)过`,
  'g',
);
const ID_IN_LIST = new RegExp(ID, 'g');
const LEADING_ID = new RegExp(String.raw`^\s*(${ID})(?!\d)`);

/** 组件里要检查的文字属性：Quiz 的题干、选项、解释，Callout 的标题，图的 alt 和图注 */
const TEXT_ATTRIBUTES = ['question', 'options', 'explanation', 'title', 'alt', 'caption'];

interface Piece {
  text: string;
  line: number;
  /** 行内代码：原文里照样显示，匹配时当成空白 */
  code?: boolean;
}

/** 一段连续的文字（一个段落、标题、表格单元格或一个组件属性），由若干片拼成，各片记着起始行号 */
export type Passage = Piece[];

function lineOf(node: unknown): number {
  return (node as { position?: { start?: { line?: number } } }).position?.start?.line ?? 0;
}

function plainText(node: unknown): string {
  const { type, value } = node as { type?: string; value?: unknown };
  if ((type === 'text' || type === 'inlineCode') && typeof value === 'string') return value;
  return childrenOf(node).map(plainText).join('');
}

/** 把课文里的链接认成课程：链接文字以编号开头，或者链接指向 /<阶段>/<课程>/ */
function linkedLesson(node: unknown, lessons: LessonLookup): string | undefined {
  const leading = LEADING_ID.exec(plainText(node))?.[1];
  if (leading !== undefined && lessons.byId.has(leading)) return leading;
  const url = (node as { url?: unknown }).url;
  if (typeof url !== 'string') return undefined;
  const [stageSlug, slug] = url.split(/[?#]/)[0]!.split('/').filter(Boolean);
  return stageSlug && slug ? lessons.byPath.get(`${stageSlug}/${slug}`) : undefined;
}

interface LessonLookup {
  byId: Map<string, { lesson: Lesson; order: number; remedial: boolean }>;
  byPath: Map<string, string>;
}

function lessonLookup(curriculum: Curriculum): LessonLookup {
  const remedialStages = new Set(
    curriculum.stages.filter((stage) => stage.optional === true).map((stage) => stage.id),
  );
  const stageSlug = new Map(curriculum.stages.map((stage) => [stage.id, stage.slug]));
  return {
    byId: new Map(
      curriculum.lessons.map((lesson, order) => [
        lesson.id,
        { lesson, order, remedial: remedialStages.has(lesson.stage) },
      ]),
    ),
    byPath: new Map(
      curriculum.lessons.map((lesson) => [
        `${stageSlug.get(lesson.stage)}/${lesson.slug}`,
        lesson.id,
      ]),
    ),
  };
}

/** 段落里的行内内容拼成一段文字：指向课程的链接换成编号，行内代码不参与匹配 */
function inlinePieces(node: unknown, lessons: LessonLookup, pieces: Piece[]): void {
  for (const child of childrenOf(node)) {
    const { type, value } = child as { type?: string; value?: unknown };
    if (type === 'text' && typeof value === 'string') {
      pieces.push({ text: value, line: lineOf(child) });
    } else if (type === 'inlineCode' && typeof value === 'string') {
      pieces.push({ text: `\`${value}\``, line: lineOf(child), code: true });
    } else if (type === 'break') {
      pieces.push({ text: '\n', line: lineOf(child) });
    } else if (type === 'link') {
      const id = linkedLesson(child, lessons);
      if (id !== undefined) pieces.push({ text: id, line: lineOf(child) });
      else inlinePieces(child, lessons, pieces);
    } else if (type !== 'image' && type !== 'mdxTextExpression') {
      inlinePieces(child, lessons, pieces);
    }
  }
}

/** 属性值里的全部字符串（选项是字符串数组） */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return Array.isArray(value) ? value.flatMap(strings) : [];
}

const SKIPPED = new Set(['code', 'yaml', 'mdxjsEsm', 'mdxFlowExpression', 'mdxTextExpression']);
const PHRASING_PARENTS = new Set(['paragraph', 'heading', 'tableCell']);

/** 取出课文里要检查的全部文字：正文段落、标题、表格，组件的文字属性，图片的 alt */
export function collectPassages(source: string, curriculum: Curriculum): Passage[] {
  const lessons = lessonLookup(curriculum);
  const passages: Passage[] = [];
  const visit = (node: unknown) => {
    const type = (node as { type?: string }).type ?? '';
    if (SKIPPED.has(type)) return;
    if (isJsx(node)) {
      for (const name of TEXT_ATTRIBUTES) {
        const value = attributeValue(node, name);
        for (const text of strings(value)) passages.push([{ text, line: lineOf(node) }]);
      }
    }
    if (type === 'image') {
      const alt = (node as { alt?: unknown }).alt;
      if (typeof alt === 'string') passages.push([{ text: alt, line: lineOf(node) }]);
    }
    if (PHRASING_PARENTS.has(type)) {
      const pieces: Piece[] = [];
      inlinePieces(node, lessons, pieces);
      if (pieces.length > 0) passages.push(pieces);
      // 段落里的图片、行内组件另有文字属性要查
    }
    for (const child of childrenOf(node)) visit(child);
  };
  visit(parseMdx(source));
  return passages;
}

export interface LessonReference {
  line: number;
  /** 说法所在的那一句，用于报错 */
  excerpt: string;
  ids: string[];
}

/** 找出「<编号> 讲过」这类说法 */
export function findReferences(passage: Passage): LessonReference[] {
  const text = passage.map((piece) => piece.text).join('');
  // 行内代码里的编号不算说法：匹配时换成等长空白，原文照样摘出来
  const masked = passage
    .map((piece) => (piece.code ? ' '.repeat(piece.text.length) : piece.text))
    .join('');
  const lineAt = (offset: number) => {
    let start = 0;
    for (const piece of passage) {
      const end = start + piece.text.length;
      if (offset < end)
        return piece.line + (piece.text.slice(0, offset - start).match(/\n/g)?.length ?? 0);
      start = end;
    }
    return passage.at(-1)?.line ?? 0;
  };
  return [...masked.matchAll(REFERENCE)].map((match) => {
    const from = match.index;
    const to = from + match[0].length;
    const sentenceStart =
      Math.max(...['。', '！', '？', '\n'].map((mark) => text.lastIndexOf(mark, from - 1))) + 1;
    const ends = ['。', '！', '？', '\n']
      .map((mark) => text.indexOf(mark, to))
      .filter((index) => index >= 0);
    const sentenceEnd = ends.length > 0 ? Math.min(...ends) + 1 : text.length;
    let excerpt = text.slice(sentenceStart, sentenceEnd).trim();
    // 长句只留说法前后一段，够定位即可
    if (excerpt.length > 100) {
      const head = Math.max(sentenceStart, from - 20);
      const tail = Math.min(sentenceEnd, to + 60);
      excerpt = `${head > sentenceStart ? '…' : ''}${text.slice(head, tail).trim()}${tail < sentenceEnd ? '…' : ''}`;
    }
    return { line: lineAt(from), excerpt, ids: match[1]!.match(ID_IN_LIST) ?? [] };
  });
}

/** 本节能把 ref 当成学过吗；不能时返回原因 */
export function orderProblem(
  ref: string,
  current: string,
  prerequisites: ReadonlySet<string>,
  curriculum: Curriculum,
): string | undefined {
  const lessons = lessonLookup(curriculum).byId;
  const target = lessons.get(ref);
  const self = lessons.get(current);
  // 不是总表里的编号（如版本号、小数）不归这项检查
  if (!target || !self || ref === current || prerequisites.has(ref)) return undefined;
  if (target.remedial && !self.remedial) {
    return `${ref} 是按需补课（R 组），没列进本节的前置课程，不能当成学过`;
  }
  if (target.order > self.order) {
    return `${ref} 排在本节（${current}）后面，读者还没学到；写成「后面 ${ref} 会讲」，或把它列进前置课程`;
  }
  return undefined;
}

/** 前置课程：lesson.json 和课文 frontmatter 里写的都算 */
function prerequisitesOf(
  repoRoot: string,
  stageSlug: string,
  slug: string,
  source: string,
): Set<string> {
  const ids = new Set<string>();
  const json = join(repoRoot, LESSONS_DIR, stageSlug, slug, 'lesson.json');
  if (existsSync(json)) {
    const result = readLessonJson(json);
    if (result.ok) for (const id of result.lesson.prerequisites) ids.add(id);
  }
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1] ?? '';
  const block = /^prerequisites:\s*\n((?:\s+-\s*.*\n?)*)/m.exec(frontmatter)?.[1] ?? '';
  for (const item of block.matchAll(/-\s*['"]?([^'"\s]+)['"]?/g)) ids.add(item[1]!);
  return ids;
}

export function findOrderProblems(
  file: string,
  source: string,
  current: string,
  prerequisites: ReadonlySet<string>,
  curriculum: Curriculum,
): CheckIssue[] {
  let passages: Passage[];
  try {
    passages = collectPassages(source, curriculum);
  } catch (error) {
    return [
      { location: file, message: `课文解析失败，无法检查课程先后：${(error as Error).message}` },
    ];
  }
  return passages.flatMap((passage) =>
    findReferences(passage).flatMap((reference) =>
      reference.ids.flatMap((id) => {
        const problem = orderProblem(id, current, prerequisites, curriculum);
        return problem
          ? [
              {
                location: `${file}:${reference.line}`,
                message: `${problem}。原文：${reference.excerpt}`,
              },
            ]
          : [];
      }),
    ),
  );
}

/** 课程先后：课文里写成「讲过 / 学过 / 演示过」的课，必须排在本节前面或列进前置课程 */
export const lessonOrderCheck: ContentCheck = {
  name: '课程先后：写成讲过、学过的课排在本节前面或是前置课程',
  run({ repoRoot, curriculum }): CheckOutcome {
    const texts = listTexts(repoRoot) ?? [];
    if (texts.length === 0) return { nothingToCheck: `${DOCS_DIR} 下还没有课文` };
    const lessons = lessonLookup(curriculum);
    return texts.flatMap((text) => {
      // 不在总表里的课文由「课文目录与课程目录一一对应」报出
      const current = lessons.byPath.get(`${text.stageSlug}/${text.slug}`);
      if (current === undefined) return [];
      const source = readFileSync(text.fileAbsolute, 'utf8');
      const prerequisites = prerequisitesOf(repoRoot, text.stageSlug, text.slug, source);
      return findOrderProblems(text.file, source, current, prerequisites, curriculum);
    });
  },
};
