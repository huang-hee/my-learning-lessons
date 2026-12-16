import { describe, expect, it } from 'vitest';
import {
  codeBlockKind,
  codeLanguageLabel,
  figureSources,
  isExternalHref,
  isQuizCorrect,
  lessonLanguageName,
  lessonPosition,
  linkDomain,
  normalizeQuiz,
  pathCandidates,
  quizOptionState,
  splitInlineCode,
} from '../theme/components/lesson/lesson-utils.ts';

describe('splitInlineCode', () => {
  it('把反引号包住的部分标为代码', () => {
    expect(splitInlineCode('用 `fetch` 和 `ReadableStream` 读取')).toEqual([
      { text: '用 ', code: false },
      { text: 'fetch', code: true },
      { text: ' 和 ', code: false },
      { text: 'ReadableStream', code: true },
      { text: ' 读取', code: false },
    ]);
  });

  it('没有反引号或只有一个反引号时原样返回', () => {
    expect(splitInlineCode('纯文字')).toEqual([{ text: '纯文字', code: false }]);
    expect(splitInlineCode('一个 ` 反引号')).toEqual([{ text: '一个 ` 反引号', code: false }]);
  });

  it('整段都是代码、空字符串', () => {
    expect(splitInlineCode('`abort()`')).toEqual([{ text: 'abort()', code: true }]);
    expect(splitInlineCode('')).toEqual([]);
  });

  it('双反引号包住含反引号的代码，两端各去掉一个空格（与 Markdown 一致）', () => {
    expect(splitInlineCode('模板字面量类型 `` `tool.${string}` `` 按前缀匹配')).toEqual([
      { text: '模板字面量类型 ', code: false },
      { text: '`tool.${string}`', code: true },
      { text: ' 按前缀匹配', code: false },
    ]);
    expect(splitInlineCode('``a`b``')).toEqual([{ text: 'a`b', code: true }]);
  });

  it('结束的反引号个数要与开头相同；不同个数的反引号留在代码里', () => {
    expect(splitInlineCode('```a``b```')).toEqual([{ text: 'a``b', code: true }]);
    expect(splitInlineCode('``a` 没有配对')).toEqual([{ text: '``a` 没有配对', code: false }]);
  });

  it('单反引号的写法不变：代码里的空格原样保留，只有一侧有空格时不去掉', () => {
    expect(splitInlineCode('` `')).toEqual([{ text: ' ', code: true }]);
    expect(splitInlineCode('`a `')).toEqual([{ text: 'a ', code: true }]);
    expect(splitInlineCode('用 `fetch`、`abort()`')).toEqual([
      { text: '用 ', code: false },
      { text: 'fetch', code: true },
      { text: '、', code: false },
      { text: 'abort()', code: true },
    ]);
  });
});

describe('pathCandidates', () => {
  it('从完整路径开始逐段省略开头，最后只留文件名', () => {
    expect(pathCandidates('lessons/stage-1/1-7/solution/src/useChatStream.ts')).toEqual([
      'lessons/stage-1/1-7/solution/src/useChatStream.ts',
      '…/stage-1/1-7/solution/src/useChatStream.ts',
      '…/1-7/solution/src/useChatStream.ts',
      '…/solution/src/useChatStream.ts',
      '…/src/useChatStream.ts',
      '…/useChatStream.ts',
    ]);
  });

  it('只有文件名时不再省略', () => {
    expect(pathCandidates('index.ts')).toEqual(['index.ts']);
  });
});

describe('codeLanguageLabel', () => {
  it('常见语言用简写，大小写不敏感', () => {
    expect(codeLanguageLabel('ts')).toBe('TS');
    expect(codeLanguageLabel('TypeScript')).toBe('TS');
    expect(codeLanguageLabel('tsx')).toBe('TSX');
    expect(codeLanguageLabel('py')).toBe('Python');
    expect(codeLanguageLabel('bash')).toBe('Shell');
  });

  it('不认识的语言转大写，纯文本和缺省不显示', () => {
    expect(codeLanguageLabel('kotlin')).toBe('KOTLIN');
    expect(codeLanguageLabel('txt')).toBeUndefined();
    expect(codeLanguageLabel(undefined)).toBeUndefined();
    expect(codeLanguageLabel('  ')).toBeUndefined();
  });
});

describe('lessonLanguageName', () => {
  it('映射常见标识，其他原样显示', () => {
    expect(lessonLanguageName('react')).toBe('React');
    expect(lessonLanguageName('Node')).toBe('Node.js');
    expect(lessonLanguageName('python')).toBe('Python');
    expect(lessonLanguageName('Kotlin')).toBe('Kotlin');
  });
});

describe('linkDomain / isExternalHref', () => {
  it('取主机名并去掉 www.', () => {
    expect(linkDomain('https://developer.mozilla.org/zh-CN/docs/Web/API/ReadableStream')).toBe(
      'developer.mozilla.org',
    );
    expect(linkDomain('https://www.example.com/a?b=1#c')).toBe('example.com');
    expect(linkDomain('http://react.dev')).toBe('react.dev');
  });

  it('站内链接和无效地址不显示域名', () => {
    expect(linkDomain('/stage-1/1-6-llm-stream-events/')).toBeUndefined();
    expect(linkDomain('https://')).toBeUndefined();
    expect(linkDomain('mailto:a@b.c')).toBeUndefined();
  });

  it('区分外链与站内链接', () => {
    expect(isExternalHref('https://react.dev')).toBe(true);
    expect(isExternalHref('//cdn.example.com/a.js')).toBe(true);
    expect(isExternalHref('/roadmap/')).toBe(false);
    expect(isExternalHref('#anchor')).toBe(false);
    expect(isExternalHref(undefined)).toBe(false);
  });
});

describe('normalizeQuiz', () => {
  const options = ['甲', '乙', '丙'];

  it('序号从 1 开始，转成下标并排序去重', () => {
    expect(normalizeQuiz({ type: 'single', options, answer: 2 })).toEqual({
      type: 'single',
      options,
      correct: [1],
    });
    expect(normalizeQuiz({ type: 'multi', options, answer: [3, 1, 3] }).correct).toEqual([0, 2]);
  });

  it('type 缺省为单选', () => {
    expect(normalizeQuiz({ options, answer: 1 }).type).toBe('single');
  });

  it('写错时抛出带题目的错误', () => {
    expect(() => normalizeQuiz({ type: 'radio', options, answer: 1 }, '题目')).toThrow(
      /自测题「题目」：type/,
    );
    expect(() => normalizeQuiz({ options: ['只有一个'], answer: 1 })).toThrow(/至少两个/);
    expect(() => normalizeQuiz({ options, answer: 0 })).toThrow(/序号 0 超出/);
    expect(() => normalizeQuiz({ options, answer: 4 })).toThrow(/序号 4 超出/);
    expect(() => normalizeQuiz({ options, answer: '1' })).toThrow(/从 1 开始/);
    expect(() => normalizeQuiz({ options, answer: [] })).toThrow(/从 1 开始/);
    expect(() => normalizeQuiz({ type: 'single', options, answer: [1, 2] })).toThrow(
      /type="multi"/,
    );
  });
});

describe('isQuizCorrect', () => {
  it('选中集合与正确集合完全一致才算对', () => {
    expect(isQuizCorrect([1], [1])).toBe(true);
    expect(isQuizCorrect([0, 2], [2, 0])).toBe(true);
    expect(isQuizCorrect([0, 2], [0])).toBe(false);
    expect(isQuizCorrect([0, 2], [0, 1, 2])).toBe(false);
    expect(isQuizCorrect([1], [])).toBe(false);
  });
});

describe('quizOptionState', () => {
  it('判定前只区分选中与否', () => {
    expect(quizOptionState(0, [1], [0], false)).toBe('selected');
    expect(quizOptionState(1, [1], [0], false)).toBe('default');
  });

  it('判定后：选中且对、选中且错、未选但正确、其余', () => {
    const correct = [0, 2];
    const selected = [0, 1];
    expect(quizOptionState(0, correct, selected, true)).toBe('correct');
    expect(quizOptionState(1, correct, selected, true)).toBe('wrong');
    expect(quizOptionState(2, correct, selected, true)).toBe('answer');
    expect(quizOptionState(3, correct, selected, true)).toBe('default');
  });
});

describe('figureSources', () => {
  const withBase = (path: string) => `/my-learning-lessons${path}`;

  it('大图：两档宽度 + 原尺寸放大', () => {
    const sources = figureSources(
      'stage-1/1-7-minimal-chat/stream-flow',
      { width: 4000, height: 2400, widths: [800, 1600, 4000] },
      withBase,
    );
    expect(sources).toEqual({
      src: '/my-learning-lessons/images/stage-1/1-7-minimal-chat/stream-flow.800.webp',
      srcSet:
        '/my-learning-lessons/images/stage-1/1-7-minimal-chat/stream-flow.800.webp 800w, ' +
        '/my-learning-lessons/images/stage-1/1-7-minimal-chat/stream-flow.1600.webp 1600w',
      zoomSrc: '/my-learning-lessons/images/stage-1/1-7-minimal-chat/stream-flow.webp',
      width: 4000,
      height: 2400,
    });
  });

  it('原图比某档窄时用实际宽度描述，相同宽度只留一档', () => {
    const between = figureSources(
      'a/b/c',
      { width: 1200, height: 600, widths: [800, 1200] },
      withBase,
    );
    expect(between.srcSet).toBe(
      '/my-learning-lessons/images/a/b/c.800.webp 800w, /my-learning-lessons/images/a/b/c.1600.webp 1200w',
    );
    const small = figureSources('a/b/c', { width: 500, height: 300, widths: [500] }, withBase);
    expect(small.srcSet).toBe('/my-learning-lessons/images/a/b/c.800.webp 500w');
  });
});

describe('lessonPosition', () => {
  it('从 1 开始数，找不到时为 0', () => {
    const lessons = [{ id: '1.1' }, { id: '1.2' }, { id: '1.3' }];
    expect(lessonPosition(lessons, '1.2')).toEqual({ index: 2, total: 3 });
    expect(lessonPosition(lessons, '9.9')).toEqual({ index: 0, total: 3 });
  });
});

describe('codeBlockKind', () => {
  it('输出块、命令块、源码分开处理', () => {
    expect(codeBlockKind('text')).toBe('output');
    expect(codeBlockKind('txt')).toBe('output');
    expect(codeBlockKind(undefined)).toBe('output');
    expect(codeBlockKind('bash')).toBe('shell');
    expect(codeBlockKind('Shell')).toBe('shell');
    expect(codeBlockKind('ts')).toBe('source');
    expect(codeBlockKind('python')).toBe('source');
  });
});

describe('figureSources 带内容哈希', () => {
  const withBase = (p: string) => `/base${p}`;
  it('清单有 hash 时每个地址都带 ?v=', () => {
    const sources = figureSources(
      's/l/a',
      { width: 4000, height: 2000, widths: [800, 1600, 4000], hash: 'abc123' },
      withBase,
    );
    expect(sources.src).toBe('/base/images/s/l/a.800.webp?v=abc123');
    expect(sources.zoomSrc).toBe('/base/images/s/l/a.webp?v=abc123');
    expect(sources.srcSet).toBe(
      '/base/images/s/l/a.800.webp?v=abc123 800w, /base/images/s/l/a.1600.webp?v=abc123 1600w',
    );
  });
});
