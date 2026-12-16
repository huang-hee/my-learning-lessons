import type { Curriculum, Lesson } from '@mll/curriculum';
import { loadCurriculum } from '@mll/curriculum/node';
import { describe, expect, it } from 'vitest';
import {
  highlightParts,
  type LessonRelevance,
  MAX_QUERY_LENGTH,
  normalizeQuery,
  compareRelevance,
  lessonRelevance,
  resultSummary,
  toLessonResults,
  trimSnippet,
  type SearchHit,
} from '../theme/components/search/search-results.ts';
import { findLessonByPath } from '../theme/lib/curriculum.ts';

const real = loadCurriculum();

/** 真实总表的课名和简介，上线状态由测试指定：不随仓库每批上线而变 */
function withPublished(ids: readonly string[] | 'all'): Curriculum {
  return {
    ...real,
    lessons: real.lessons.map((lesson) => ({
      ...lesson,
      status: ids === 'all' || ids.includes(lesson.id) ? 'published' : 'writing',
    })),
  };
}

// 默认只有 1.7、2.19 已上线，其余（如 1.11）编写中
const fixture = withPublished(['1.7', '2.19']);
const resolverOf = (curriculum: Curriculum) => (link: string) => findLessonByPath(curriculum, link);
const resolve = resolverOf(fixture);
const order = (lesson: Lesson) => real.lessons.findIndex((item) => item.id === lesson.id);

describe('normalizeQuery', () => {
  it('去掉首尾空白；1 个汉字照常保留', () => {
    expect(normalizeQuery('  流 ')).toBe('流');
    expect(normalizeQuery('   ')).toBe('');
  });

  it('超过 100 个字符只取前 100 个，且不拆开代理对', () => {
    const long = '断'.repeat(150);
    expect(normalizeQuery(long)).toHaveLength(MAX_QUERY_LENGTH);
    const emoji = '😀'.repeat(120);
    const result = normalizeQuery(emoji);
    expect(Array.from(result)).toHaveLength(MAX_QUERY_LENGTH);
    expect(result).toBe('😀'.repeat(100));
  });
});

describe('trimSnippet', () => {
  it('框架的三个点统一成省略号', () => {
    expect(trimSnippet('...服务端补发。断线续传时...', '断线续传')).toBe(
      '…服务端补发。断线续传时…',
    );
  });

  it('命中词前文太长时从命中词附近开始，前面用省略号', () => {
    const text = `${'前'.repeat(40)}断线续传之后`;
    const result = trimSnippet(text, '断线续传', 10);
    expect(result).toBe(`…${'前'.repeat(10)}断线续传之后`);
  });

  it('找不到命中词时原样返回（整理空白）', () => {
    expect(trimSnippet('a  b\nc', 'x')).toBe('a b c');
  });
});

describe('highlightParts', () => {
  it('切出所有命中段，忽略大小写', () => {
    expect(highlightParts('SSE 与 sse', 'sse')).toEqual([
      { text: 'SSE', hit: true },
      { text: ' 与 ', hit: false },
      { text: 'sse', hit: true },
    ]);
  });

  it('搜索词为空或没有命中', () => {
    expect(highlightParts('文字', '')).toEqual([{ text: '文字', hit: false }]);
    expect(highlightParts('', '')).toEqual([]);
    expect(highlightParts('文字', '无')).toEqual([{ text: '文字', hit: false }]);
  });
});

describe('toLessonResults', () => {
  const hits: SearchHit[] = [
    {
      type: 'content',
      title: '',
      header: '规格',
      link: '/stage-2/2-19-agent-core-node/#规格',
      statement: '...服务端从这个序号之后补发。断线续传时事件不重复...',
    },
    {
      type: 'content',
      title: '',
      header: '为什么需要',
      link: '/stage-1/1-7-minimal-chat/#为什么需要',
      statement: '后面的任务状态机、断线续传，都在这个页面的基础上叠加。',
    },
    {
      type: 'header',
      title: '',
      header: ' > 契约测试说明',
      link: '/stage-2/2-19-agent-core-node/#契约测试说明',
    },
    // 不对应任何课程的页面（如路线图）与编写中的课都不出现在结果里
    { type: 'content', title: '', header: '', link: '/roadmap', statement: '断线续传' },
    {
      type: 'content',
      title: '',
      header: '',
      link: '/stage-1/1-11-resume/',
      statement: '断线续传',
    },
  ];

  const slug219 = real.lessons.find((lesson) => lesson.id === '2.19')?.slug;
  const slug17 = real.lessons.find((lesson) => lesson.id === '1.7')?.slug;
  const slug111 = real.lessons.find((lesson) => lesson.id === '1.11')?.slug;
  const fixed = hits.map((hit) => ({
    ...hit,
    link: hit.link
      .replace('2-19-agent-core-node', slug219 ?? '')
      .replace('1-7-minimal-chat', slug17 ?? '')
      .replace('1-11-resume', slug111 ?? ''),
  }));

  it('只保留已上线课程，同一课程的结果排在一起', () => {
    const results = toLessonResults(fixed, '断线续传', resolve, order);
    expect(results.map((result) => [result.lesson.id, result.section])).toEqual([
      ['2.19', '规格'],
      ['2.19', '契约测试说明'],
      ['1.7', '为什么需要'],
    ]);
    expect(resultSummary(results)).toBe('3 条结果，来自 2 节课');
  });

  it('正文命中用片段并标出命中词；小节命中用课程的「讲什么」', () => {
    const results = toLessonResults(fixed, '断线续传', resolve, order);
    expect(results[0]?.snippet).toEqual([
      { text: '…服务端从这个序号之后补发。', hit: false },
      { text: '断线续传', hit: true },
      { text: '时事件不重复…', hit: false },
    ]);
    const header = results[1];
    expect(header?.snippet.map((part) => part.text).join('')).toBe(header?.lesson.summary);
  });

  it('重复条目去重，空结果计数为 0', () => {
    const first = fixed[0]!;
    expect(toLessonResults([first, first], '断线续传', resolve, order)).toHaveLength(1);
    expect(resultSummary([])).toBe('0 条结果，来自 0 节课');
  });
});

describe('课程之间的相关度排序', () => {
  const base: LessonRelevance = {
    titleHit: false,
    summaryHit: false,
    headerHit: false,
    contentSections: 0,
    order: 0,
  };
  const sorted = (items: (Partial<LessonRelevance> & { order: number })[]) =>
    items
      .map((item) => ({ ...base, ...item }))
      .sort(compareRelevance)
      .map((item) => item.order);

  it('命中课名 > 命中课程简介 > 命中小节标题 > 正文命中的小节数多', () => {
    expect(
      sorted([
        { order: 1, contentSections: 4 },
        { order: 2, headerHit: true, contentSections: 9 },
        { order: 3, titleHit: true },
        { order: 4, contentSections: 1 },
        { order: 5, summaryHit: true },
      ]),
    ).toEqual([3, 5, 2, 1, 4]);
  });

  it('相关度相同时按课程顺序', () => {
    expect(
      sorted([
        { order: 9, headerHit: true, contentSections: 2 },
        { order: 3, headerHit: true, contentSections: 2 },
      ]),
    ).toEqual([3, 9]);
  });

  it('正文命中按小节去重；课名、简介包含搜索词时算命中', () => {
    const lesson = { ...real.lessons[0]!, title: '断线续传与重放', summary: '讲断线续传' };
    const hits: SearchHit[] = [
      { type: 'content', title: 'x', header: 'A', link: '/x', statement: '' },
      { type: 'content', title: 'x', header: 'A', link: '/x', statement: '' },
      { type: 'content', title: 'x', header: 'B', link: '/x', statement: '' },
    ];
    expect(lessonRelevance(lesson, hits, '断线续传', 5)).toEqual({
      titleHit: true,
      summaryHit: true,
      headerHit: false,
      contentSections: 2,
      order: 5,
    });
  });

  it('命中小节标题的课排在正文命中更多的课前面，即使框架先给出后者的条目', () => {
    const lesson17 = real.lessons.find((lesson) => lesson.id === '1.7')!;
    const lesson219 = real.lessons.find((lesson) => lesson.id === '2.19')!;
    const link17 = `/${real.stages.find((stage) => stage.id === lesson17.stage)!.slug}/${lesson17.slug}/`;
    const link219 = `/${real.stages.find((stage) => stage.id === lesson219.stage)!.slug}/${lesson219.slug}/`;
    const content = (link: string, header: string): SearchHit => ({
      type: 'content',
      title: 't',
      header,
      link,
      statement: `${header} 断线续传`,
    });
    const hits: SearchHit[] = [
      content(link17, '一'),
      content(link17, '二'),
      content(link17, '三'),
      content(link17, '四'),
      { type: 'header', title: 't', header: `${lesson219.title} > 断线续传`, link: link219 },
    ];
    const results = toLessonResults(hits, '断线续传', resolve, order);
    expect(results[0]?.lesson.id).toBe('2.19');
    expect(results.slice(1).every((result) => result.lesson.id === '1.7')).toBe(true);
  });
});

describe('真实课程数据的搜索排序', () => {
  const lessonOf = (id: string) => real.lessons.find((lesson) => lesson.id === id)!;
  const linkOf = (id: string) => {
    const lesson = lessonOf(id);
    return `/${real.stages.find((stage) => stage.id === lesson.stage)!.slug}/${lesson.slug}/`;
  };
  // 框架给出的条目：每节课只在正文里命中，前面的课命中小节更多，排序只能靠课名或简介拉开
  const contentHits = (ids: string[], query: string): SearchHit[] =>
    ids.flatMap((id, index) =>
      Array.from({ length: ids.length - index + 2 }, (_, section) => ({
        type: 'content' as const,
        title: lessonOf(id).title,
        header: `小节 ${section}`,
        link: linkOf(id),
        statement: `……${query}……`,
      })),
    );
  // 这几节课的上线状态不影响排序规则：全部按已上线处理
  const resolveAll = resolverOf(withPublished('all'));
  const firstLesson = (ids: string[], query: string) =>
    toLessonResults(contentHits(ids, query), query, resolveAll, order)[0]?.lesson.id;

  it('「断线续传」：2.19 的简介命中，排在正文命中更多的 1.7 前面', () => {
    expect(lessonOf('2.19').summary).toContain('断线续传');
    expect(firstLesson(['1.7', '2.19'], '断线续传')).toBe('2.19');
  });

  it('「事件循环」：3.9 的课名命中，排在最前', () => {
    expect(firstLesson(['1.7', '2.19', '3.9'], '事件循环')).toBe('3.9');
  });

  it('「流式」：1.7 的课名命中，排在只有简介命中的 2.19 前面', () => {
    expect(lessonOf('2.19').summary).toContain('流式');
    expect(firstLesson(['2.19', '3.9', '1.7'], '流式')).toBe('1.7');
  });
});
