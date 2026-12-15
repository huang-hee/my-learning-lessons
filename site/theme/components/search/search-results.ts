// 搜索结果整理：匹配由框架的全文搜索完成，这里只把命中条目对应到课程、整理片段与计数
import type { Lesson } from '@mll/curriculum';

/** 搜索词上限：超出部分不参与搜索，避免超长输入拖慢索引匹配 */
export const MAX_QUERY_LENGTH = 100;

/** 与框架 DefaultMatchResultItem 同形的最小子集：只依赖用到的字段 */
export interface SearchHit {
  type: 'title' | 'header' | 'content';
  title: string;
  header: string;
  link: string;
  statement?: string;
}

export interface SnippetPart {
  text: string;
  hit: boolean;
}

export interface LessonResult {
  key: string;
  lesson: Lesson;
  link: string;
  /** 所在小节；命中课程名时为空 */
  section: string;
  snippet: SnippetPart[];
}

/** 去掉首尾空白，按字符（不拆代理对）截到上限 */
export function normalizeQuery(raw: string): string {
  const trimmed = raw.trim();
  const chars = Array.from(trimmed);
  return chars.length > MAX_QUERY_LENGTH ? chars.slice(0, MAX_QUERY_LENGTH).join('') : trimmed;
}

/** 框架用三个点表示省略，界面统一成省略号 */
function tidyEllipsis(text: string): string {
  return text
    .replace(/^\s*(\.\.\.|…)\s*/, '…')
    .replace(/\s*(\.\.\.|…)\s*$/, '…')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 片段以命中词附近为起点：命中词前保留至多 maxLead 个字，再往前用「…」省略 */
export function trimSnippet(text: string, query: string, maxLead = 24): string {
  const clean = tidyEllipsis(text);
  const index = query ? clean.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (index < 0) return clean;
  const leadStart = clean.startsWith('…') ? 1 : 0;
  if (index - leadStart <= maxLead) return clean;
  return `…${clean.slice(index - maxLead)}`;
}

/** 按命中词切成普通段和命中段，忽略大小写；搜索词为空时整段返回 */
export function highlightParts(text: string, query: string): SnippetPart[] {
  if (!query) return text ? [{ text, hit: false }] : [];
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const parts: SnippetPart[] = [];
  let cursor = 0;
  let index = lowerText.indexOf(lowerQuery);
  while (index >= 0) {
    if (index > cursor) parts.push({ text: text.slice(cursor, index), hit: false });
    parts.push({ text: text.slice(index, index + query.length), hit: true });
    cursor = index + query.length;
    index = lowerText.indexOf(lowerQuery, cursor);
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), hit: false });
  return parts;
}

/** 标题命中时框架给的是「课程名 > 小节 > 子小节」，界面只显示最后一级 */
function sectionOf(hit: SearchHit): string {
  if (hit.type === 'title') return '';
  const segments = hit.header.split(' > ');
  const last = segments.at(-1) ?? '';
  return last === hit.title ? '' : last;
}

/** 一节课在本次搜索里的命中情况，用于课程之间排序 */
export interface LessonRelevance {
  /** 课名命中搜索词 */
  titleHit: boolean;
  /** 课程简介（总表里的「讲什么」）命中搜索词 */
  summaryHit: boolean;
  /** 有小节标题命中搜索词 */
  headerHit: boolean;
  /** 正文命中的小节数（同一小节多处命中只算一次） */
  contentSections: number;
  /** 课程在总表里的位置，相关度相同时按它排 */
  order: number;
}

/** 课程之间的相关度：命中课名 > 命中课程简介 > 命中小节标题 > 正文命中的小节数多；都相同按课程顺序 */
export function compareRelevance(a: LessonRelevance, b: LessonRelevance): number {
  if (a.titleHit !== b.titleHit) return a.titleHit ? -1 : 1;
  if (a.summaryHit !== b.summaryHit) return a.summaryHit ? -1 : 1;
  if (a.headerHit !== b.headerHit) return a.headerHit ? -1 : 1;
  if (a.contentSections !== b.contentSections) return b.contentSections - a.contentSections;
  return a.order - b.order;
}

/** 由一节课的命中条目算出相关度 */
export function lessonRelevance(
  lesson: Lesson,
  hits: readonly SearchHit[],
  query: string,
  order: number,
): LessonRelevance {
  const lowerQuery = query.toLowerCase();
  const titleHit =
    hits.some((hit) => hit.type === 'title') ||
    (lowerQuery !== '' && lesson.title.toLowerCase().includes(lowerQuery));
  // 简介不在框架的搜索索引里，直接拿总表数据比对
  const summaryHit = lowerQuery !== '' && lesson.summary.toLowerCase().includes(lowerQuery);
  const headerHit = hits.some((hit) => hit.type === 'header');
  const contentSections = new Set(
    hits.filter((hit) => hit.type === 'content').map((hit) => hit.header),
  ).size;
  return { titleHit, summaryHit, headerHit, contentSections, order };
}

/**
 * 把框架的命中条目整理成课程结果：找不到对应已上线课程的条目丢弃（只搜已上线课程），
 * 同一课程的结果排在一起、课程内保持框架给出的顺序，课程之间按 compareRelevance 排。
 */
export function toLessonResults(
  hits: readonly SearchHit[],
  query: string,
  resolveLesson: (link: string) => Lesson | undefined,
  lessonOrder: (lesson: Lesson) => number,
): LessonResult[] {
  const groups = new Map<string, { lesson: Lesson; hits: SearchHit[]; results: LessonResult[] }>();
  const seen = new Set<string>();
  for (const hit of hits) {
    const lesson = resolveLesson(hit.link);
    if (!lesson || lesson.status !== 'published') continue;
    let group = groups.get(lesson.id);
    if (!group) {
      group = { lesson, hits: [], results: [] };
      groups.set(lesson.id, group);
    }
    group.hits.push(hit);
    const section = sectionOf(hit);
    const source = hit.type === 'content' && hit.statement ? hit.statement : lesson.summary;
    const text = hit.type === 'content' ? trimSnippet(source, query) : source;
    const key = `${hit.link}|${hit.type}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    group.results.push({
      key,
      lesson,
      link: hit.link,
      section,
      snippet: highlightParts(text, query),
    });
  }
  return [...groups.values()]
    .map((group) => ({
      results: group.results,
      relevance: lessonRelevance(group.lesson, group.hits, query, lessonOrder(group.lesson)),
    }))
    .sort((a, b) => compareRelevance(a.relevance, b.relevance))
    .flatMap((group) => group.results);
}

export function resultSummary(results: readonly LessonResult[]): string {
  const lessons = new Set(results.map((result) => result.lesson.id)).size;
  return `${results.length} 条结果，来自 ${lessons} 节课`;
}
