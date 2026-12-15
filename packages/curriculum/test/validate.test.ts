import { describe, expect, it } from 'vitest';
import {
  expectedStageSlug,
  lessonSlugPrefix,
  validateCurriculum,
  type Curriculum,
  type CurriculumIssue,
  type Lesson,
} from '../src/index.ts';

function lesson(id: string, slugName: string, overrides: Partial<Lesson> = {}): Lesson {
  return {
    id,
    stage: id.slice(0, id.indexOf('.')),
    slug: `${lessonSlugPrefix(id)}${slugName}`,
    title: `课程 ${id}`,
    summary: '讲什么',
    deliverable: '练习产物',
    kind: 'lesson',
    status: 'writing',
    ...overrides,
  };
}

function validFixture(): Curriculum {
  return {
    version: 1,
    milestones: [{ id: 'm1', title: '里程碑', afterStage: '1' }],
    stages: [
      { id: '0', slug: 'stage-0', title: '起步', goal: '目标', direction: 'A', optional: false },
      { id: 'R', slug: 'remedial', title: '补课', goal: '目标', direction: 'A', optional: true },
      { id: '1', slug: 'stage-1', title: '流式', goal: '目标', direction: 'A', optional: false },
    ],
    lessons: [
      lesson('0.1', 'guide'),
      lesson('0.2', 'setup'),
      lesson('R.1', 'narrowing'),
      lesson('1.1', 'event-loop', { status: 'published' }),
      lesson('1.2', 'chat-client', { kind: 'project' }),
    ],
  };
}

function issuesOf(data: unknown): CurriculumIssue[] {
  const result = validateCurriculum(data);
  if (result.ok) throw new Error('期望校验失败，实际通过');
  return result.issues;
}

describe('validateCurriculum', () => {
  it('合法数据通过，并原样返回', () => {
    const data = validFixture();
    const result = validateCurriculum(data);
    expect(result).toEqual({ ok: true, curriculum: data });
  });

  it('允许 $schema 字段', () => {
    expect(validateCurriculum({ $schema: './x.json', ...validFixture() }).ok).toBe(true);
  });

  it('不是对象时失败', () => {
    expect(issuesOf(null)).toHaveLength(1);
    expect(issuesOf([])).toHaveLength(1);
  });

  it('字段错误时给出路径', () => {
    const data = validFixture() as unknown as { lessons: Record<string, unknown>[] };
    data.lessons[1]!.status = 'draft';
    data.lessons[2]!.extra = true;
    const paths = issuesOf(data).map((issue) => issue.path);
    expect(paths).toContain('lessons[1].status');
    expect(paths).toContain('lessons[2]');
  });

  it('version 不是 1 时失败', () => {
    expect(issuesOf({ ...validFixture(), version: 2 })[0]?.path).toBe('version');
  });

  it.each([
    ['1.07', '前导零'],
    ['1', '缺序号'],
    ['r.1', '小写 r'],
    ['1.0', '序号从 1 开始'],
  ])('编号格式 %s（%s）不合法', (id) => {
    const data = validFixture();
    data.lessons[3] = { ...data.lessons[3]!, id };
    expect(issuesOf(data).map((issue) => issue.path)).toContain('lessons[3].id');
  });

  it('slug 含大写或连续连字符时失败', () => {
    const data = validFixture();
    data.lessons[0]!.slug = '0-1-Guide';
    data.lessons[1]!.slug = '0-2--setup';
    const paths = issuesOf(data).map((issue) => issue.path);
    expect(paths).toEqual(['lessons[0].slug', 'lessons[1].slug']);
  });

  it('空白文本失败', () => {
    const data = validFixture();
    data.lessons[0]!.title = '   ';
    expect(issuesOf(data)[0]?.path).toBe('lessons[0].title');
  });

  it('编号重复', () => {
    const data = validFixture();
    data.lessons[1] = lesson('0.1', 'other');
    expect(issuesOf(data)).toContainEqual({ path: 'lessons[1].id', message: '编号「0.1」重复' });
  });

  it('slug 重复', () => {
    const data = validFixture();
    data.lessons[1]!.slug = data.lessons[0]!.slug;
    const issue = issuesOf(data).find((item) => item.path === 'lessons[1].slug');
    expect(issue?.message).toContain('与 0.1 重复');
  });

  it('slug 没有以编号开头，或只有编号前缀', () => {
    const data = validFixture();
    data.lessons[0]!.slug = 'guide';
    data.lessons[1]!.slug = '0-1-setup';
    data.lessons[2]!.slug = 'r-1';
    const paths = issuesOf(data).map((issue) => issue.path);
    expect(paths).toEqual(['lessons[0].slug', 'lessons[1].slug', 'lessons[2].slug']);
  });

  it('所属阶段不存在，或与编号不符', () => {
    const data = validFixture();
    data.lessons[0]!.stage = '9';
    data.lessons[1]!.stage = '1';
    const issues = issuesOf(data);
    expect(issues).toContainEqual({ path: 'lessons[0].stage', message: '阶段「9」不存在' });
    expect(issues).toContainEqual({
      path: 'lessons[1].stage',
      message: '编号「0.2」应属于阶段「0」',
    });
  });

  it('阶段 id 重复、目录名不符合约定、optional 与补课组不一致', () => {
    const data = validFixture();
    data.stages[0]!.slug = 'stage-zero';
    data.stages[1]!.optional = false;
    data.stages[2] = { ...data.stages[2]!, id: '0', slug: 'stage-0' };
    const paths = issuesOf(data)
      .map((issue) => issue.path)
      .filter((path) => path.startsWith('stages'));
    expect(paths).toEqual(['stages[0].slug', 'stages[1].optional', 'stages[2].id']);
  });

  it('里程碑 id 重复、引用的阶段不存在', () => {
    const data = validFixture();
    data.milestones.push({ id: 'm1', title: '另一个', afterStage: '5' });
    const paths = issuesOf(data).map((issue) => issue.path);
    expect(paths).toEqual(['milestones[1].id', 'milestones[1].afterStage']);
  });

  it('阶段内编号不连续', () => {
    const data = validFixture();
    data.lessons[1] = lesson('0.3', 'setup');
    expect(issuesOf(data)).toEqual([
      { path: 'lessons[1].id', message: '编号不连续：这里应为「0.2」，实际为「0.3」' },
    ]);
  });

  it('阶段内顺序颠倒', () => {
    const data = validFixture();
    [data.lessons[0], data.lessons[1]] = [data.lessons[1]!, data.lessons[0]!];
    expect(issuesOf(data)[0]).toEqual({
      path: 'lessons[0].id',
      message: '编号不连续：这里应为「0.1」，实际为「0.2」',
    });
  });

  it('课程没有按阶段顺序排列', () => {
    const data = validFixture();
    const [r1] = data.lessons.splice(2, 1);
    data.lessons.push(r1!);
    expect(issuesOf(data)).toContainEqual({
      path: 'lessons[4].id',
      message: '「R.1」的位置不符合阶段顺序',
    });
  });

  it('某个阶段没有课程', () => {
    const data = validFixture();
    data.lessons = data.lessons.filter((item) => item.stage !== 'R');
    expect(issuesOf(data)).toEqual([{ path: 'lessons[2].id', message: '阶段「R」没有课程' }]);

    const tail = validFixture();
    tail.lessons = tail.lessons.filter((item) => item.stage !== '1');
    expect(issuesOf(tail)).toEqual([{ path: 'lessons', message: '阶段「1」没有课程' }]);

    const head = validFixture();
    head.lessons = head.lessons.filter((item) => item.stage !== '0');
    expect(issuesOf(head)).toEqual([{ path: 'lessons[0].id', message: '阶段「0」没有课程' }]);
  });
});

describe('命名约定', () => {
  it('阶段目录名', () => {
    expect(expectedStageSlug('0')).toBe('stage-0');
    expect(expectedStageSlug('11')).toBe('stage-11');
    expect(expectedStageSlug('R')).toBe('remedial');
  });

  it('课程目录名前缀', () => {
    expect(lessonSlugPrefix('1.7')).toBe('1-7-');
    expect(lessonSlugPrefix('10.12')).toBe('10-12-');
    expect(lessonSlugPrefix('R.1')).toBe('r-1-');
  });
});
