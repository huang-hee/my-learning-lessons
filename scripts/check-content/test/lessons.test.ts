import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Curriculum } from '@mll/curriculum';
import { loadCurriculum } from '@mll/curriculum/node';
import { afterEach, describe, expect, it } from 'vitest';
import { lessonJsonCheck } from '../src/checks/lesson-json.ts';
import { lessonTextCheck } from '../src/checks/lesson-text.ts';
import { buildSizeCheck, lessonImagesCheck } from '../src/checks/publish-size.ts';
import {
  findInlineCode,
  findPlaceholders,
  findSectionProblems,
  inlineCodeCheck,
} from '../src/checks/text-structure.ts';
import type { CheckOutcome } from '../src/types.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** 只留 1.7 一节已上线课程的总表，其余都改成编写中，方便构造各种情况。 */
function curriculumWithOnly17(): Curriculum {
  const curriculum = loadCurriculum();
  return {
    ...curriculum,
    lessons: curriculum.lessons.map((lesson) => ({
      ...lesson,
      status: lesson.id === '1.7' ? 'published' : 'writing',
    })),
  };
}

function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'check-lessons-'));
  roots.push(root);
  return root;
}

/** 复制真实的 1.7 课程目录（不含依赖），保证 lesson.json 与总表一致。 */
function copyLesson17(root: string): void {
  const from = join(repoRoot, 'lessons/stage-1/1-7-minimal-chat');
  cpSync(from, join(root, 'lessons/stage-1/1-7-minimal-chat'), {
    recursive: true,
    filter: (source) => !source.includes('node_modules'),
  });
}

async function issuesOf(outcome: CheckOutcome | Promise<CheckOutcome>) {
  const resolved = await outcome;
  return Array.isArray(resolved) ? resolved : [];
}

describe('lesson.json 与课程总表一致', () => {
  it('没有已上线课程时说明没有可检查的内容', () => {
    const curriculum = curriculumWithOnly17();
    curriculum.lessons.find((lesson) => lesson.id === '1.7')!.status = 'writing';
    const outcome = lessonJsonCheck.run({ repoRoot: makeRoot(), curriculum });
    expect(outcome).toEqual({ nothingToCheck: '总表里还没有已上线的课程' });
  });

  it('有已上线课程而 lessons 目录不存在时报出缺失，不空过', async () => {
    const outcome = lessonJsonCheck.run({
      repoRoot: makeRoot(),
      curriculum: curriculumWithOnly17(),
    });
    expect((await issuesOf(outcome)).map((issue) => issue.location)).toEqual([
      'lessons/stage-1/1-7-minimal-chat',
    ]);
  });

  it('lesson.json 里声明的分步快照目录不存在时报出', async () => {
    const root = makeRoot();
    copyLesson17(root);
    rmSync(join(root, 'lessons/stage-1/1-7-minimal-chat/examples/steps/step2'), {
      recursive: true,
    });
    const issues = await issuesOf(
      lessonJsonCheck.run({ repoRoot: root, curriculum: curriculumWithOnly17() }),
    );
    expect(issues.map((issue) => issue.location)).toEqual([
      'lessons/stage-1/1-7-minimal-chat/lesson.json steps[1].dir',
    ]);
  });

  it('放快照的目录里，没写进 steps 的子目录要报出来', async () => {
    const root = makeRoot();
    copyLesson17(root);
    mkdirSync(join(root, 'lessons/stage-1/1-7-minimal-chat/examples/steps/step9'), {
      recursive: true,
    });
    const issues = await issuesOf(
      lessonJsonCheck.run({ repoRoot: root, curriculum: curriculumWithOnly17() }),
    );
    expect(issues.map((issue) => issue.location)).toEqual([
      'lessons/stage-1/1-7-minimal-chat/examples/steps/step9',
    ]);
  });

  it('课程目录与总表一致时没有问题', async () => {
    const root = makeRoot();
    copyLesson17(root);
    expect(
      await issuesOf(lessonJsonCheck.run({ repoRoot: root, curriculum: curriculumWithOnly17() })),
    ).toEqual([]);
  });

  it('报出编号不一致、前置课程不存在、目录缺失、多余目录和已上线却没有目录的课程', async () => {
    const root = makeRoot();
    copyLesson17(root);
    const lessonJson = join(root, 'lessons/stage-1/1-7-minimal-chat/lesson.json');
    write(
      root,
      'lessons/stage-1/1-7-minimal-chat/lesson.json',
      JSON.stringify({
        ...(JSON.parse(readFileSync(lessonJson, 'utf8')) as object),
        title: '改过的课名',
        prerequisites: ['9.99'],
      }),
    );
    rmSync(join(root, 'lessons/stage-1/1-7-minimal-chat/tests'), { recursive: true });
    write(root, 'lessons/stage-1/1-99-unknown/lesson.json', '{}');
    const curriculum = curriculumWithOnly17();
    curriculum.lessons.find((lesson) => lesson.id === '3.9')!.status = 'published';

    const messages = (await issuesOf(lessonJsonCheck.run({ repoRoot: root, curriculum }))).map(
      (issue) => `${issue.location} ${issue.message}`,
    );
    expect(messages).toEqual([
      'lessons/stage-1/1-7-minimal-chat/lesson.json title 应为「最小流式对话页」，实际为「改过的课名」',
      'lessons/stage-1/1-7-minimal-chat/lesson.json prerequisites[0] 课程「9.99」不在总表中',
      'lessons/stage-1/1-7-minimal-chat/lesson.json 判题测试目录不存在：lessons/stage-1/1-7-minimal-chat/tests',
      'lessons/stage-1/1-99-unknown 课程总表里没有目录名为「1-99-unknown」的课程',
      'lessons/stage-3/3-9-asyncio 「3.9 asyncio：事件循环、任务与取消」已上线，但没有课程目录',
    ]);
  });
});

describe('课文目录与课程目录一一对应', () => {
  it('有已上线课程时，没有站点或课文文件改了名都报出缺失，不空过', async () => {
    const root = makeRoot();
    const curriculum = curriculumWithOnly17();
    const missing = '「1.7 最小流式对话页」已上线，但没有课文（index.mdx）';
    const messages = async () =>
      (await issuesOf(lessonTextCheck.run({ repoRoot: root, curriculum }))).map(
        (issue) => issue.message,
      );
    expect(await messages()).toEqual([missing]);
    write(root, 'site/docs/stage-1/1-7-minimal-chat/index.mdx.bak', '# 1.7');
    expect(await messages()).toEqual([missing]);
  });

  it('没有已上线课程时说明没有可检查的内容', () => {
    const curriculum = curriculumWithOnly17();
    curriculum.lessons.find((lesson) => lesson.id === '1.7')!.status = 'writing';
    expect(lessonTextCheck.run({ repoRoot: makeRoot(), curriculum })).toEqual({
      nothingToCheck: '总表里还没有已上线的课程',
    });
  });

  it.each([
    ['没有 frontmatter', '# 正文', '缺少 lesson'],
    ['误用 id', '---\nid: 1.7\n---\n', '缺少 lesson'],
    ['写成数字', '---\nlesson: 1.7\n---\n', 'lesson 必须是字符串'],
    ['指向另一节课', "---\nlesson: '1.8'\n---\n", 'lesson「1.8」与本课编号不一致'],
    ['YAML 语法错误', '---\nlesson: [\n---\n', 'frontmatter YAML 无法解析'],
  ])('课文 %s 时报出正确编号', async (_caseName, source, message) => {
    const root = makeRoot();
    const file = 'site/docs/stage-1/1-7-minimal-chat/index.mdx';
    write(root, file, source);
    write(root, 'lessons/stage-1/1-7-minimal-chat/lesson.json', '{}');
    const issues = await issuesOf(
      lessonTextCheck.run({ repoRoot: root, curriculum: curriculumWithOnly17() }),
    );
    expect(issues.map((issue) => issue.location)).toEqual([file]);
    expect(issues[0]?.message).toContain(message);
    expect(issues[0]?.message).toContain("lesson: '1.7'");
  });

  it('按 YAML 解析多行课号和其他元数据，忽略正文里的 lesson 字样', async () => {
    const root = makeRoot();
    const source = [
      '---',
      'description: |',
      '  第一行',
      '  ---',
      '  lesson: 9.9',
      'lesson: >-',
      '  1.7',
      "prerequisites: ['1.6']",
      '---',
      '',
      'lesson: 9.9',
    ].join('\r\n');
    write(root, 'site/docs/stage-1/1-7-minimal-chat/index.md', source);
    write(root, 'lessons/stage-1/1-7-minimal-chat/lesson.json', '{}');
    expect(
      await issuesOf(lessonTextCheck.run({ repoRoot: root, curriculum: curriculumWithOnly17() })),
    ).toEqual([]);
  });

  it('报出编写中课程有课文、课文没有课程目录、已上线课程没有课文', async () => {
    const root = makeRoot();
    write(root, 'site/docs/stage-1/1-8-incremental-markdown/index.mdx', '# 1.8');
    write(root, 'lessons/stage-1/1-7-minimal-chat/lesson.json', '{}');
    const messages = (
      await issuesOf(lessonTextCheck.run({ repoRoot: root, curriculum: curriculumWithOnly17() }))
    ).map((issue) => issue.message);
    expect(messages).toEqual([
      expect.stringContaining('「1.8」还在编写中，不应有课文'),
      '没有对应的课程目录 lessons/stage-1/1-8-incremental-markdown',
      '「1.7 最小流式对话页」已上线，但没有课文（index.mdx）',
    ]);
  });
});

describe('课文里的代码块', () => {
  it('命令行、输出、目录树可以直接写；其他语言必须引用源文件，引用时内容留空', () => {
    const source = [
      '```bash',
      'pnpm lesson test 1.7',
      '```',
      '```tsx file="lessons/stage-1/1-7-minimal-chat/solution/src/useChatStream.ts" region="append"',
      '```',
      '```ts',
      'const a = 1;',
      '```',
      '````md',
      '```ts',
      '嵌在外层代码块里的不算',
      '```',
      '````',
      '```ts file="a.ts"',
      'const copy = 1;',
      '```',
      '```',
      '没写语言',
      '```',
    ].join('\n');
    const issues = findInlineCode('x.mdx', source);
    expect(issues.map((issue) => issue.location)).toEqual([
      'x.mdx:6',
      'x.mdx:9',
      'x.mdx:14',
      'x.mdx:17',
    ]);
    expect(issues[0]?.message).toContain('「ts」代码块要用 file=');
    expect(issues[1]?.message).toContain('「md」代码块要用 file=');
    expect(issues[2]?.message).toContain('内容要留空');
    expect(issues[3]?.message).toContain('代码块要写语言');
  });

  it('有已上线课程却一篇课文都没有时判为失败，不空过', async () => {
    const outcome = inlineCodeCheck.run({
      repoRoot: makeRoot(),
      curriculum: curriculumWithOnly17(),
    });
    expect((await issuesOf(outcome))[0]?.message).toContain('找不到任何课文');
  });

  it('没写语言的代码块，提示目录树也用 text（站点的高亮器不认识 tree）', () => {
    const [issue] = findInlineCode('x.mdx', ['```', 'a/', '```'].join('\n'));
    expect(issue?.message).toContain('输出和目录树用 text');
    expect(issue?.message).not.toContain('tree');
  });

  it('引用块里的围栏也能识别', () => {
    const source = ['> 注意：', '> ```ts', '> const a = 1;', '> ```'].join('\n');
    expect(findInlineCode('x.mdx', source).map((issue) => issue.location)).toEqual(['x.mdx:2']);
  });

  it('缩进 4 格以上的围栏也能识别', () => {
    const source = ['1. 第一步', '', '    ```ts', '    const a = 1;', '    ```'].join('\n');
    expect(findInlineCode('x.mdx', source).map((issue) => issue.location)).toEqual(['x.mdx:3']);
  });
});

describe('占位标记', () => {
  it('报出正文、代码块、组件属性、表格里的 TODO、FIXME、待补充、待填', () => {
    const source = [
      '正文 TODO-3 这里还没写',
      '```bash',
      'pnpm lesson test 2.19  # FIXME',
      '```',
      '<Figure name="a" alt="待补充" />',
      '| 用例数 | 待填 |',
      '没问题的一行：TODOS、todo 不算',
      '讲解起始代码时写的 `// TODO：中断请求` 也不算',
    ].join('\n');
    expect(findPlaceholders('x.mdx', source).map((issue) => issue.location)).toEqual([
      'x.mdx:1',
      'x.mdx:3',
      'x.mdx:5',
      'x.mdx:6',
    ]);
  });
});

describe('课文小节顺序', () => {
  it('按固定顺序时没有问题，缺少的小节可以不写', () => {
    const source = [
      '## 学习目标',
      '## 为什么需要',
      '```bash',
      '## 代码块里的不算',
      '```',
      '## 动手写',
      '### 第一步',
      '## 小结',
    ].join('\n');
    expect(findSectionProblems('x.mdx', source, 'lesson')).toEqual([]);
  });

  it('标题末尾的自定义锚点 {#id} 不影响识别', () => {
    const source = ['## 学习目标 {#goals}', '## 原理 {#how-it-works}'].join('\n');
    expect(findSectionProblems('x.mdx', source, 'lesson')).toEqual([]);
  });

  it('报出顺序颠倒、重复、不认识的小节和普通课里的实战小节', () => {
    const source = [
      '## 学习目标',
      '## 小结',
      '## 动手写',
      '## 小结',
      '## 心得',
      '## 设计取舍',
    ].join('\n');
    expect(findSectionProblems('x.mdx', source, 'lesson').map((issue) => issue.message)).toEqual([
      '「动手写」应在「小结」之前',
      '「小结」重复出现',
      expect.stringContaining('「心得」不是课文的固定小节'),
      '「设计取舍」只有实战课才有',
      '「设计取舍」应在「小结」之前',
    ]);
  });

  it('实战课可以有规格、契约测试说明、设计取舍', () => {
    const source = [
      '## 为什么需要',
      '## 规格',
      '## 契约测试说明',
      '## 动手写',
      '## 设计取舍',
      '## 小结',
    ].join('\n');
    expect(findSectionProblems('x.mdx', source, 'project')).toEqual([]);
  });
});

describe('发布体积', () => {
  it('没有构建产物时判为失败；有原图却没有生成图片时判为失败，没有原图时通过', async () => {
    const root = makeRoot();
    const context = { repoRoot: root, curriculum: curriculumWithOnly17() };
    expect((await issuesOf(buildSizeCheck.run(context)))[0]?.message).toContain(
      '先运行 pnpm build',
    );
    expect(await issuesOf(lessonImagesCheck.run(context))).toEqual([]);
    mkdirSync(join(root, 'site/doc_build'), { recursive: true });
    expect((await issuesOf(buildSizeCheck.run(context)))[0]?.message).toContain('构建产物是空的');
    write(root, 'site/docs/stage-1/1-7-minimal-chat/assets/flow.png', 'png');
    expect((await issuesOf(lessonImagesCheck.run(context)))[0]?.message).toContain(
      '还没有生成发布文件',
    );
  });

  it('单节课的图片超过 2 MB 时报出', async () => {
    const root = makeRoot();
    write(root, 'site/docs/public/images/stage-1/1-7-minimal-chat/a.webp', 'x'.repeat(1024 * 1024));
    write(
      root,
      'site/docs/public/images/stage-1/1-7-minimal-chat/b.webp',
      'x'.repeat(1024 * 1024 + 1),
    );
    write(root, 'site/docs/public/images/stage-3/3-9-asyncio/a.webp', 'x'.repeat(1024));
    // 2.19 有原图却没有生成结果
    write(root, 'site/docs/stage-2/2-19-agent-core-node/assets/flow.png', 'png');
    const issues = await issuesOf(
      lessonImagesCheck.run({ repoRoot: root, curriculum: curriculumWithOnly17() }),
    );
    expect(issues.map((issue) => issue.location)).toEqual([
      'site/docs/public/images/stage-1/1-7-minimal-chat',
      'site/docs/public/images/stage-2/2-19-agent-core-node',
    ]);
    expect(issues[0]?.message).toContain('「1.7」的图片合计 2.00 MB，超过 2.00 MB');
  });
});
