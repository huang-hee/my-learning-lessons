import { join } from 'node:path';
import type { Lesson } from '@mll/curriculum';
import { describe, expect, it } from 'vitest';
import {
  applyDepthExemptions,
  findDepthProblems,
  findImageProblems,
  type LessonImage,
} from '../src/checks/lesson-depth.ts';
import { measureLesson } from '../src/lesson-metrics.ts';
import { printResults } from '../src/report.ts';

const FILE = join(import.meta.dirname, 'index.mdx');
const han = (count: number) => '字'.repeat(count);

/** 只有标题和一句话的骨架课 */
const SKELETON = `# 垃圾回收

## 为什么需要

服务变慢时要会看日志。

## 原理

对象在堆上分配。

## 动手写

### 第 1 步：打印

写代码。

## 常见错误

忘记加参数。

## 自测题

<Quiz type="single" question="问" options={['甲', '乙']} answer={0} />

## 练习

改一改。

## 小结

学完了。

## 延伸阅读

无。
`;

/** 刚好达到下限的讲解课 */
const COMPLETE = `# 课

## 为什么需要

${han(500)}

## 原理

### 一

${han(400)}

<Figure src="./assets/a.png" alt="图" />

### 二

${han(400)}

\`\`\`text title="运行输出"
1
\`\`\`

\`\`\`text title="运行输出"
2
\`\`\`

### 三

${han(400)}

\`\`\`text title="运行输出"
3
\`\`\`

## 动手写

### 第 1 步：先写

${han(400)}

满足 2 条

### 第 2 步：再写

${han(400)}

满足 5 条

## 常见错误

### 错一

${han(20)}

### 错二

${han(20)}

### 错三

${han(20)}

### 错四

${han(20)}

## 自测题

${'<Quiz type="single" question="问" options={[\'甲\', \'乙\']} answer={0} />\n\n'.repeat(5)}
## 练习

改一改。

## 小结

学完了。

## 延伸阅读

无。
`;

const rulesOf = (source: string, goals = 3) => [
  ...new Set(
    findDepthProblems('index.mdx', measureLesson(source, FILE), 'lesson', goals).map(
      (finding) => finding.rule,
    ),
  ),
];

describe('findDepthProblems', () => {
  it('骨架课不能通过，报错写明现在多少、至少多少、还差多少', () => {
    expect(rulesOf(SKELETON)).toEqual(
      expect.arrayContaining([
        '正文长度',
        '原理长度',
        '原理分节',
        '原理配图',
        '讲解例子',
        '分步',
        '常见错误',
        '自测题',
      ]),
    );
    const problems = findDepthProblems('index.mdx', measureLesson(SKELETON, FILE), 'lesson', 3);
    const length = problems.find((finding) => finding.rule === '正文长度');
    expect(length?.message).toMatch(/至少要 2400，还差 \d+/);
  });

  it('刚好达到下限的课通过', () => {
    expect(rulesOf(COMPLETE)).toEqual([]);
  });

  it('少一个小节、学习目标不够时报出', () => {
    expect(rulesOf(COMPLETE.replace('## 小结', '## 总结'))).toContain('小节齐全');
    expect(rulesOf(COMPLETE, 2)).toEqual(['学习目标']);
  });

  it('分步的条数和 lesson.json 的 steps 不一致时报出', () => {
    const metrics = measureLesson(COMPLETE, FILE);
    const steps = (passed: number[]) =>
      findDepthProblems('index.mdx', metrics, 'lesson', 3, { passed, sharedSolution: false }).map(
        (finding) => finding.rule,
      );
    expect(steps([2, 5])).toEqual([]);
    expect(steps([3, 5])).toEqual(['每步条数']);
  });
});

describe('findImageProblems', () => {
  const image = (over: Partial<LessonImage> = {}): LessonImage => ({
    lessonId: '1.1',
    file: 'a/assets/x.png',
    width: 4000,
    height: 2000,
    hash: 'h1',
    hasDrawio: true,
    script: 'import drawio_kit',
    ...over,
  });

  it('尺寸够、源文件齐全、不重复时通过', () => {
    const one = image();
    expect(findImageProblems(one, [one, image({ file: 'b.png', hash: 'h2' })], false)).toEqual([]);
  });

  it('同一张图多课共用、尺寸不够、缺源文件时报出', () => {
    const one = image({ width: 1600, height: 900, script: undefined, hasDrawio: false });
    const other = image({ lessonId: '1.2', file: 'b/assets/y.png' });
    const rules = findImageProblems(one, [one, other], false).map((finding) => finding.rule);
    expect(rules).toContain('图片规格');
    expect(rules).toContain('图片重复');
  });
});

describe('豁免清单', () => {
  const lesson = { id: '1.1' } as Lesson;
  const finding = { rule: '正文长度' as const, location: 'x', message: '短' };
  const exempt = new Map([
    ['1.1', { rules: new Set(['正文长度']), reason: '旧课', until: '重写时' }],
  ]);

  it('登记过的课只警告，不影响结论；没登记的报错', () => {
    const depths = [{ lesson, file: 'x', findings: [finding] }];
    const listed = applyDepthExemptions(depths, exempt);
    expect(listed).toEqual({ issues: [], warnings: [finding] });
    expect(printResults([{ name: '下限', ...listed }], '检查')).toBe(0);
    expect(applyDepthExemptions(depths, new Map()).issues).toEqual([finding]);
  });

  it('已经达标却还在清单里时报错', () => {
    const { issues } = applyDepthExemptions([{ lesson, file: 'x', findings: [] }], exempt);
    expect(issues[0]?.message).toContain('从清单里删掉');
  });
});
