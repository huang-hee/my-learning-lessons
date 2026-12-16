import { readFileSync } from 'node:fs';
import type { Curriculum, LessonKind } from '@mll/curriculum';
import { DOCS_DIR, listTexts, type LessonText } from '../lesson-files.ts';
import { metaValue, scanMarkdown } from '../markdown.ts';
import type { CheckIssue, CheckOutcome, ContentCheck } from '../types.ts';

/**
 * 可以不引用源文件的代码块：命令行、输出、纯文本、目录树。
 * 其余代码块必须用 file= 引用仓库里可运行的源文件（REQ-005）。
 */
export const INLINE_LANGUAGES: ReadonlySet<string> = new Set([
  // 命令行
  'bash',
  'sh',
  'shell',
  'zsh',
  'console',
  'powershell',
  'ps1',
  'cmd',
  'bat',
  // 输出、纯文本和目录树。目录树也写 text：站点的高亮器不认识 tree，会让构建失败
  'text',
  'txt',
  'plaintext',
  'output',
  'log',
]);

/**
 * 课文小节的固定顺序（REQ-004）。没有内容的小节可以不写，但出现的小节必须按这个顺序。
 * 「规格」「契约测试说明」「设计取舍」只有实战课有。
 */
export const SECTION_ORDER: readonly { title: string; projectOnly?: boolean }[] = [
  { title: '学习目标' },
  { title: '前置课程' },
  { title: '为什么需要' },
  { title: '规格', projectOnly: true },
  { title: '契约测试说明', projectOnly: true },
  { title: '原理' },
  { title: '动手写' },
  { title: '设计取舍', projectOnly: true },
  { title: '常见错误' },
  { title: '自测题' },
  { title: '练习' },
  { title: '小结' },
  { title: '延伸阅读' },
];

/**
 * 对每篇课文执行检查。没有任何课文时：总表里没有已上线课程才算「没有可检查的内容」；
 * 有已上线课程却一篇课文都没有，说明课文缺失或放错了位置，判为失败，不能空过。
 */
function forEachText(
  repoRoot: string,
  curriculum: Curriculum,
  inspect: (text: LessonText, source: string) => CheckIssue[],
): CheckOutcome {
  const texts = listTexts(repoRoot) ?? [];
  if (texts.length === 0) {
    const published = curriculum.lessons.some((lesson) => lesson.status === 'published');
    return published
      ? [{ location: DOCS_DIR, message: '总表里有已上线的课程，但找不到任何课文，无法检查' }]
      : { nothingToCheck: '总表里还没有已上线的课程' };
  }
  return texts.flatMap((text) => inspect(text, readFileSync(text.fileAbsolute, 'utf8')));
}

export function findInlineCode(file: string, source: string): CheckIssue[] {
  const issues: CheckIssue[] = [];
  for (const fence of scanMarkdown(source).fences) {
    const location = `${file}:${fence.line}`;
    const referenced = metaValue(fence.meta, 'file');
    if (referenced !== undefined) {
      if (fence.body.trim() !== '') {
        issues.push({
          location,
          message: `引用 ${referenced} 的代码块内容要留空，代码由构建时从源文件读取`,
        });
      }
      continue;
    }
    if (fence.lang === '') {
      issues.push({
        location,
        message: '代码块要写语言：命令行用 bash，输出和目录树用 text，代码用 file= 引用源文件',
      });
    } else if (!INLINE_LANGUAGES.has(fence.lang)) {
      issues.push({
        location,
        message: `「${fence.lang}」代码块要用 file="…" 引用仓库里的源文件，不能在课文里另写一份`,
      });
    }
  }
  return issues;
}

export function findSectionProblems(file: string, source: string, kind: LessonKind): CheckIssue[] {
  const issues: CheckIssue[] = [];
  const order = new Map(
    SECTION_ORDER.map((section, index) => [section.title, { ...section, index }]),
  );
  let previous: { title: string; index: number } | undefined;

  for (const heading of scanMarkdown(source).headings.filter((item) => item.depth === 2)) {
    const location = `${file}:${heading.line}`;
    const section = order.get(heading.text);
    if (section === undefined) {
      issues.push({
        location,
        message: `「${heading.text}」不是课文的固定小节，二级标题只能用：${SECTION_ORDER.map((item) => item.title).join('、')}`,
      });
      continue;
    }
    if (section.projectOnly === true && kind !== 'project') {
      issues.push({ location, message: `「${section.title}」只有实战课才有` });
    }
    if (previous !== undefined && section.index <= previous.index) {
      issues.push({
        location,
        message:
          section.index === previous.index
            ? `「${section.title}」重复出现`
            : `「${section.title}」应在「${previous.title}」之前`,
      });
      continue;
    }
    previous = section;
  }
  return issues;
}

export const inlineCodeCheck: ContentCheck = {
  name: '课文里没有未引用源文件的代码块',
  run({ repoRoot, curriculum }) {
    return forEachText(repoRoot, curriculum, (text, source) => findInlineCode(text.file, source));
  },
};

export const sectionOrderCheck: ContentCheck = {
  name: '课文小节按固定顺序排列',
  run({ repoRoot, curriculum }) {
    const kinds = new Map(curriculum.lessons.map((lesson) => [lesson.slug, lesson.kind]));
    return forEachText(repoRoot, curriculum, (text, source) =>
      findSectionProblems(text.file, source, kinds.get(text.slug) ?? 'lesson'),
    );
  },
};

/** 未填的占位标记：正文、代码块、组件属性、表格里都算。 */
const PLACEHOLDER_MARK = /\b(?:TODO|FIXME)\b|待补充|待填/;

/**
 * 找出课文里没填的占位标记，报文件和行号。
 * 只看课文文件本身，行内代码除外：用 file= 引用的源代码不在课文里，讲解起始代码时写的 `TODO` 也不算。
 */
export function findPlaceholders(file: string, source: string): CheckIssue[] {
  return source.split(/\r?\n/).flatMap((line, index) => {
    // 行内代码里的 TODO 是在讲解代码（如起始代码留给学习者的提示），不是没填的占位
    const match = PLACEHOLDER_MARK.exec(line.replace(/`[^`]*`/g, ''));
    if (match === null) return [];
    const snippet = line.trim().slice(0, 60);
    return [
      { location: `${file}:${index + 1}`, message: `有没填的占位标记「${match[0]}」：${snippet}` },
    ];
  });
}

export const placeholderCheck: ContentCheck = {
  name: '已上线课程的课文里没有未填的占位标记',
  run({ repoRoot, curriculum }) {
    const published = new Set(
      curriculum.lessons
        .filter((lesson) => lesson.status === 'published')
        .map((lesson) => lesson.slug),
    );
    return forEachText(repoRoot, curriculum, (text, source) =>
      published.has(text.slug) ? findPlaceholders(text.file, source) : [],
    );
  },
};
