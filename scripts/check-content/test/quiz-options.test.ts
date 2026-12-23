import { describe, expect, it } from 'vitest';
import {
  correctIsUniqueLongest,
  displayLength,
  displayText,
  findQuizProblems,
  parseQuizzes,
} from '../src/checks/quiz-options.ts';

const quiz = (options: string[], answer: number | number[], extra = '') =>
  `<Quiz question="题" options={${JSON.stringify(options)}} answer={${JSON.stringify(answer)}} explanation="解释"${extra} />`;

/** 课文：frontmatter + 若干道题，每道单独成段 */
const lesson = (...quizzes: string[]) =>
  [
    '---',
    'lesson: "9.9"',
    'goals:',
    '  - "{不是 MDX 表达式}"',
    '---',
    '',
    '## 自测题',
    '',
    ...quizzes.flatMap((q) => [q, '']),
  ].join('\n');

const messages = (source: string) =>
  findQuizProblems('x.mdx', source).map((issue) => issue.message);

describe('解析', () => {
  it('读出组内外的题、题号与行号；frontmatter 不当 MDX 解析', () => {
    const source = lesson(
      quiz(['甲', '乙'], 1),
      [
        '<SelfCheck>',
        '',
        quiz(['甲', '乙'], 2, ' remedial="R.1"'),
        '',
        quiz(['a', 'b', 'c'], [1, 3], ' type="multi"'),
        '',
        '</SelfCheck>',
      ].join('\n'),
      quiz(['甲', '乙'], 1),
    );
    const parsed = parseQuizzes(source);
    expect(parsed.map((item) => [item.number, item.inSelfCheck, item.type, item.answer])).toEqual([
      [1, false, 'single', [1]],
      [1, true, 'single', [2]],
      [2, true, 'multi', [1, 3]],
      [2, false, 'single', [1]],
    ]);
    expect(parsed[0]?.line).toBe(9);
    expect(parsed[0]?.options).toEqual(['甲', '乙']);
  });

  it('属性写成算不出来的表达式时报出', () => {
    expect(
      messages(lesson('<Quiz question="题" options={opts} answer={1} explanation="解释" />')),
    ).toEqual([expect.stringContaining('options 要写成字面量')]);
  });
});

describe('显示长度', () => {
  it('反引号不计，双反引号里的反引号计入', () => {
    expect(displayText('用 `fetch`')).toBe('用 fetch');
    expect(displayLength('`` `a` ``')).toBe(3);
    expect(displayLength('中文😀')).toBe(3);
  });

  it('正确项是唯一最长一项才算；并列最长不算', () => {
    const base = {
      line: 1,
      number: 1,
      inSelfCheck: false,
      type: 'single',
      explanation: 'x',
      unreadable: [],
    };
    expect(
      correctIsUniqueLongest({ ...base, options: ['短', '最长的一项', '中等长'], answer: [2] }),
    ).toBe(true);
    expect(
      correctIsUniqueLongest({ ...base, options: ['一样长', '一样长啊'.slice(0, 3)], answer: [1] }),
    ).toBe(false);
    expect(correctIsUniqueLongest({ ...base, options: ['`长长长长`', '短短'], answer: [1] })).toBe(
      true,
    );
  });
});

describe('正确项最长', () => {
  const long = (answer: number) =>
    quiz(
      ['甲', '乙', '丙', '丁'].map((text, index) =>
        index + 1 === answer ? '这一项明显更长' : text,
      ),
      answer,
    );
  const plain = (answer: number) => quiz(['一一', '二二', '三三', '四四'], answer);

  it('超过一半判失败，列出题号', () => {
    const result = messages(lesson(long(1), long(2), long(3), plain(4)));
    expect(result).toEqual([
      expect.stringMatching(/4 道单选题里有 3 道.*第 1 题.*第 2 题.*第 3 题/),
    ]);
  });

  it('恰好一半不判；少于 4 道单选题不判', () => {
    expect(messages(lesson(long(1), long(2), plain(3), plain(4)))).toEqual([]);
    expect(messages(lesson(long(1), long(2), long(3)))).toEqual([]);
  });

  it('多选题不计入', () => {
    const multi = quiz(['甲', '这一项明显更长', '乙乙'], [2, 3], ' type="multi"');
    expect(messages(lesson(long(1), plain(2), plain(3), plain(4), multi, multi))).toEqual([]);
  });
});

describe('答案位置集中', () => {
  const at = (answer: number) => quiz(['一一', '二二', '三三', '四四'], answer);

  it('同一位置超过六成判失败，列出分布', () => {
    expect(messages(lesson(at(2), at(2), at(2), at(2), at(1)))).toEqual([
      '5 道单选题里有 4 道的正确答案在第 2 项，超过六成。分布：第 1 项 1 道、第 2 项 4 道',
    ]);
  });

  it('恰好六成不判；少于 5 道不判', () => {
    expect(messages(lesson(at(2), at(2), at(2), at(1), at(3)))).toEqual([]);
    expect(messages(lesson(at(2), at(2), at(2), at(2)))).toEqual([]);
  });
});

describe('题型', () => {
  it('single、multi 和不写都可以', () => {
    expect(
      messages(
        lesson(
          quiz(['甲', '乙'], 1),
          quiz(['甲', '乙'], 2, ' type="single"'),
          quiz(['甲', '乙', '丙'], [1, 3], ' type="multi"'),
          quiz(['甲', '乙', '丙'], [1, 3], " type={'multi'}"),
        ),
      ),
    ).toEqual([]);
  });

  it.each([
    [' type="multiple"', 'multiple'],
    [" type={'multiple'}", 'multiple'],
    [' type="Multi"', 'Multi'],
    [' type="multi "', 'multi '],
    [' type=""', ''],
    [' type={1}', '1'],
    [" type={['multi']}", '["multi"]'],
  ])('组件不认识的写法%s报出课号、文件和行号', (attribute, received) => {
    const source = lesson(quiz(['甲', '乙'], 1), quiz(['甲', '乙', '丙'], [1, 3], attribute));
    expect(findQuizProblems('x.mdx', source)).toEqual([
      {
        location: 'x.mdx:11',
        message: `9.9 课第 2 题（第 11 行）写错，打开这一页会报错。自测题：type 只能是 "single" 或 "multi"，收到 ${JSON.stringify(received)}`,
      },
    ]);
  });

  it('自测组里的题也检查', () => {
    const source = lesson(
      ['<SelfCheck>', '', quiz(['甲', '乙'], 1, ' type="radio"'), '', '</SelfCheck>'].join('\n'),
    );
    expect(messages(source)).toEqual([expect.stringContaining('自测组第 1 题（第 11 行）写错')]);
  });

  it('算不出来的表达式只报要写成字面量', () => {
    expect(messages(lesson(quiz(['甲', '乙'], 1, ' type={kind}')))).toEqual([
      expect.stringContaining('type 要写成字面量'),
    ]);
  });
});

describe('组件不接受的选项和答案', () => {
  const problems = (source: string) => findQuizProblems('x.mdx', lesson(source));
  const reported = (reason: string) => ({
    location: 'x.mdx:9',
    message: `9.9 课第 1 题（第 9 行）写错，打开这一页会报错。${reason}`,
  });

  it.each(['', ' type="single"'])('单选题写了多个答案（题型写作「%s」）', (type) => {
    expect(problems(quiz(['甲', '乙', '丙'], [1, 3], type))).toEqual([
      reported('自测题：单选题只能有一个正确答案，多个正确答案请用 type="multi"'),
    ]);
  });

  it.each(['', ' type="multi"'])('选项少于两个（题型写作「%s」）', (type) => {
    const error = reported('自测题：options 需要至少两个字符串选项');
    expect(problems(quiz(['甲'], [1], type))).toEqual([error]);
    expect(problems(quiz([], [1], type))).toContainEqual(error);
  });

  it('一个答案都没写', () => {
    expect(messages(lesson(quiz(['甲', '乙'], [], ' type="multi"')))).toEqual([
      expect.stringContaining('answer 写正确选项的序号'),
    ]);
  });

  it('组件接受的写法不报', () => {
    expect(problems(quiz(['甲', '乙'], [2]))).toEqual([]);
    expect(problems(quiz(['甲', '乙'], [2, 2]))).toEqual([]);
    expect(problems(quiz(['甲', '乙'], [2], ' type="multi"'))).toEqual([]);
  });

  it('题型和选项都写错时两条都报', () => {
    expect(messages(lesson(quiz(['甲'], 1, ' type="multiple"')))).toEqual([
      expect.stringContaining('type 只能是'),
      expect.stringContaining('options 需要至少两个'),
    ]);
  });
});

describe('单题问题', () => {
  it('answer 超出选项范围', () => {
    expect(messages(lesson(quiz(['甲', '乙'], 3)))).toEqual([
      expect.stringContaining('answer 3 超出选项范围（1～2）'),
    ]);
    expect(messages(lesson(quiz(['甲', '乙', '丙'], [0, 2], ' type="multi"')))).toEqual([
      expect.stringContaining('answer 0 超出选项范围'),
    ]);
  });

  it('选项重复（按显示文字比较）', () => {
    expect(messages(lesson(quiz(['`a`', '乙', 'a'], 2)))).toEqual([
      expect.stringContaining('第 1 项和第 3 项重复'),
    ]);
  });

  it('缺 explanation 或为空', () => {
    expect(messages(lesson('<Quiz question="题" options={["甲", "乙"]} answer={1} />'))).toEqual([
      expect.stringContaining('缺少 explanation'),
    ]);
    expect(
      messages(lesson('<Quiz question="题" options={["甲", "乙"]} answer={1} explanation="  " />')),
    ).toEqual([expect.stringContaining('缺少 explanation')]);
  });

  it('课文解析失败时报错，不中断其他课文的检查', () => {
    expect(messages('<Quiz options={[} />')).toEqual([expect.stringContaining('课文解析失败')]);
  });
});

describe('写在表达式或 export 里的 Quiz', () => {
  it('{…} 表达式和 export 里的 Quiz 报出所在行，直接写的标签照常检查', () => {
    const source = [
      quiz(['甲', '乙'], 1),
      '',
      "{[1].map(() => <Quiz question=\"d\" options={['x', 'x']} answer={3} />)}",
      '',
      'export const Q = () => <Quiz question="f" options={[\'x\']} answer={9} />',
      '',
      '段落里 {<Quiz question="g" options={["x", "y"]} answer={1} />} 也算',
    ].join('\n');
    const issues = findQuizProblems('x.mdx', source);
    expect(issues.map((issue) => issue.location)).toEqual(['x.mdx:3', 'x.mdx:5', 'x.mdx:7']);
    expect(issues.every((issue) => issue.message.startsWith('Quiz 要直接写成标签'))).toBe(true);
  });

  it('表达式里没有 Quiz 时不报', () => {
    expect(messages(lesson(quiz(['甲', '乙'], 1), '{1 + 1}', 'export const n = 1'))).toEqual([]);
  });
});
