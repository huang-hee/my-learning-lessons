import { loadCurriculum } from '@mll/curriculum/node';
import { describe, expect, it } from 'vitest';
import {
  collectPassages,
  findOrderProblems,
  findReferences,
  orderProblem,
} from '../src/checks/lesson-order.ts';

const curriculum = loadCurriculum();
const none = new Set<string>();

/** 在 1.4 的课文里写 body，返回报出的「行号 编号」 */
const hits = (body: string, current = '1.4', prerequisites: ReadonlySet<string> = none) =>
  findOrderProblems(
    'x.mdx',
    `---\nlesson: '${current}'\n---\n\n${body}\n`,
    current,
    prerequisites,
    curriculum,
  ).map((issue) => `${issue.location.split(':')[1]} ${/^(\S+)/.exec(issue.message)?.[1]}`);

const references = (body: string) =>
  collectPassages(body, curriculum).flatMap((passage) =>
    findReferences(passage).map((reference) => reference.ids.join(',')),
  );

describe('认出「<编号> 讲过」这类说法', () => {
  it('讲过 / 学过 / 演示过 / 见过 / 用过 / 写过 / 做过 / 实现过，以及「里 / 中」「已经」', () => {
    expect(
      references(
        [
          '1.7 讲过。1.7 学过。1.7 演示过。1.7 见过。1.7 用过。1.7 写过。1.7 做过。1.7 实现过。',
          '1.7 里讲过的错误。1.7 中已经演示过。R.3 讲过。',
        ].join('\n\n'),
      ),
    ).toEqual(['1.7', '1.7', '1.7', '1.7', '1.7', '1.7', '1.7', '1.7', '1.7', '1.7', 'R.3']);
  });

  it('列举的多个编号都算', () => {
    expect(references('1.3、1.7 讲过这件事。')).toEqual(['1.3,1.7']);
  });

  it('链接写法：链接文字是编号，或链接指向课程', () => {
    expect(references('[1.7](/stage-1/1-7-minimal-chat/) 讲过它的格式。')).toEqual(['1.7']);
    expect(references('[最小流式对话页](/stage-1/1-7-minimal-chat/) 里讲过。')).toEqual(['1.7']);
    expect(references('[1.7 最小流式对话页](/stage-1/1-7-minimal-chat/#x) 演示过。')).toEqual([
      '1.7',
    ]);
  });

  it('不误报：将来时、「的…会用到」、否定、行内代码、代码块', () => {
    expect(
      references(
        [
          '后面 1.7 会讲。1.7 的对话页会用到它。1.7 没讲过这一点。',
          '版本号 `1.7 讲过` 写在代码里。',
          '```text\n1.7 讲过\n```',
        ].join('\n\n'),
      ),
    ).toEqual([]);
  });

  it('组件属性：Quiz 的题干、选项、解释，Callout 标题，图的 alt 和图注', () => {
    expect(
      references(
        [
          '<Quiz question="1.7 讲过什么？" options={[\'1.7 演示过\', \'乙\']} answer={1} explanation="1.7 里讲过" />',
          '<Callout title="1.7 讲过">正文</Callout>',
          '<Figure src="a.png" alt="1.7 演示过的页面" caption="1.7 用过的图" />',
          '![1.7 见过的截图](a.png)',
        ].join('\n\n'),
      ),
    ).toEqual(['1.7', '1.7', '1.7', '1.7', '1.7', '1.7', '1.7']);
  });
});

describe('课程先后', () => {
  it('排在后面的课判失败，报出行号；排在前面的、本节自己不判', () => {
    expect(hits('1.3 讲过转换流。\n\n1.7 演示过乱码。\n\n1.4 写过解析器。')).toEqual(['7 1.7']);
  });

  it('列进前置课程就可以写成讲过', () => {
    expect(hits('1.7 演示过乱码。', '1.4', new Set(['1.7']))).toEqual([]);
  });

  it('R 组：主线课没把它列进前置课程判失败，列了就行；R 组之间按编号顺序', () => {
    expect(hits('R.3 讲过。', '1.4')).toEqual(['5 R.3']);
    expect(hits('R.3 讲过。', '1.4', new Set(['R.3']))).toEqual([]);
    expect(hits('R.3 讲过。', 'R.4')).toEqual([]);
    expect(hits('R.5 讲过。', 'R.4')).toEqual(['5 R.5']);
  });

  it('补课组的课只能把排在它前面的课（阶段 0）当成学过', () => {
    expect(orderProblem('0.4', 'R.3', none, curriculum)).toBeUndefined();
    expect(orderProblem('1.2', 'R.3', none, curriculum)).toMatch(/排在本节（R\.3）后面/);
  });

  it('不在总表里的编号（版本号等）不归这项检查', () => {
    expect(orderProblem('9.99', '1.4', none, curriculum)).toBeUndefined();
    expect(hits('Node 24.1 讲过？')).toEqual([]);
  });

  it('报错带原文', () => {
    const [issue] = findOrderProblems(
      'x.mdx',
      '1.7 演示过切在汉字中间、`\\r\\n` 中间的后果。',
      '1.4',
      none,
      curriculum,
    );
    expect(issue?.message).toContain('原文：1.7 演示过切在汉字中间、`\\r\\n` 中间的后果。');
  });
});
