import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expectedStageSlug, type Curriculum, type Lesson } from '@mll/curriculum';
import { CliError, ExitCode } from './exit-codes.ts';
import { readLessonJson, type LessonJson } from './lesson-json.ts';

/** 一节课在本机上的全部位置，都是绝对路径。 */
export interface LessonLocation {
  lesson: Lesson;
  meta: LessonJson;
  /** lessons/<阶段>/<课程>/ */
  lessonDir: string;
  starterDir: string;
  solutionDir: string;
  testsDir: string;
  /** workspace/<编号>/：学习者写代码的地方 */
  workspaceDir: string;
}

export function lessonDirOf(repoRoot: string, lesson: Lesson): string {
  return join(repoRoot, 'lessons', expectedStageSlug(lesson.stage), lesson.slug);
}

export function workspaceRoot(repoRoot: string): string {
  return join(repoRoot, 'workspace');
}

/**
 * 按 lesson.json 的 paths 解析起始代码、参考答案、判题测试的位置。
 * paths 里的路径相对仓库根；没写的默认是课程目录下的同名目录。
 */
export function resolveLessonPaths(
  repoRoot: string,
  lessonDir: string,
  meta: Pick<LessonJson, 'paths'>,
): { starterDir: string; solutionDir: string; testsDir: string } {
  const pick = (key: 'starter' | 'solution' | 'tests') => {
    const custom = meta.paths?.[key];
    return custom === undefined ? join(lessonDir, key) : join(repoRoot, custom);
  };
  return { starterDir: pick('starter'), solutionDir: pick('solution'), testsDir: pick('tests') };
}

/** 把学习者输入的编号规范化：`1-7`、`1_7`、`r.1` 都当作 `1.7`、`R.1`。 */
export function normalizeLessonInput(input: string): string {
  return input
    .trim()
    .replace(/[-_\s]+/g, '.')
    .replace(/^r(?=\.)/i, 'R')
    .replace(/\.0+(\d)/g, '.$1');
}

/** 按编号或目录名找到课程；找不到返回 undefined。 */
export function findLesson(curriculum: Curriculum, input: string): Lesson | undefined {
  const normalized = normalizeLessonInput(input);
  return curriculum.lessons.find(
    (lesson) => lesson.id === normalized || lesson.slug === input.trim().toLowerCase(),
  );
}

export function levenshtein(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0]!;
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j]!;
      previous[j] = Math.min(
        above + 1,
        previous[j - 1]! + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return previous[b.length]!;
}

/**
 * 找相近的编号：编辑距离不超过 2 的课程；距离相同时同一阶段的、已上线的排前面；最多 3 个。
 * 只比编号，不比课名，学习者输错的几乎都是编号。
 */
export function similarLessons(curriculum: Curriculum, input: string, limit = 3): Lesson[] {
  const normalized = normalizeLessonInput(input);
  const stage = normalized.split('.')[0];
  const rank = (lesson: Lesson) =>
    Number(lesson.stage !== stage) * 2 + Number(lesson.status !== 'published');
  return curriculum.lessons
    .map((lesson) => ({ lesson, distance: levenshtein(normalized, lesson.id) }))
    .filter(({ distance }) => distance <= 2)
    .sort((a, b) => a.distance - b.distance || rank(a.lesson) - rank(b.lesson))
    .slice(0, limit)
    .map(({ lesson }) => lesson);
}

export function publishedLessons(curriculum: Curriculum): Lesson[] {
  return curriculum.lessons.filter((lesson) => lesson.status === 'published');
}

export function describeLesson(lesson: Lesson): string {
  return `${lesson.id} ${lesson.title}${lesson.status === 'writing' ? '（编写中）' : ''}`;
}

/** 线上路线图：已上线课程的完整列表，与 README「在线阅读」的站点地址一致 */
export const ROADMAP_URL = 'https://huang-hee.github.io/my-learning-lessons/roadmap/';

/** 已上线课程的提示：只给节数和完整列表在哪，不逐个列出（全部上线后有一百多节） */
export function publishedHint(curriculum: Curriculum): string {
  const count = publishedLessons(curriculum).length;
  return count > 0
    ? `已上线 ${count} 节，完整列表见 ${ROADMAP_URL} 或 curriculum/curriculum.json`
    : '还没有已上线的课程';
}

/**
 * 从学习者输入定位一节课，并读出 lesson.json。
 * 编号写错、课程还在编写、课程目录或 lesson.json 有问题时抛 CliError，信息里给出下一步怎么做。
 */
export function locateLesson(
  repoRoot: string,
  curriculum: Curriculum,
  input: string,
): LessonLocation {
  const lesson = findLesson(curriculum, input);
  if (lesson === undefined) {
    const similar = similarLessons(curriculum, input);
    const lines = [`没有编号为「${input}」的课程。`];
    if (similar.length > 0) {
      lines.push('你是不是要找：', ...similar.map((item) => `  ${describeLesson(item)}`));
    }
    lines.push(publishedHint(curriculum));
    throw new CliError(lines.join('\n'), ExitCode.usage);
  }

  const lessonDir = lessonDirOf(repoRoot, lesson);
  // 给学习者看的路径统一用 /，Windows 上不和其余输出混用两种分隔符
  const relativeDir = relative(repoRoot, lessonDir).split('\\').join('/');
  if (!existsSync(lessonDir)) {
    const reason =
      lesson.status === 'writing'
        ? `「${lesson.id} ${lesson.title}」还在编写中，暂时没有代码。`
        : `「${lesson.id} ${lesson.title}」的课程目录 ${relativeDir} 不存在。`;
    throw new CliError(`${reason}\n${publishedHint(curriculum)}`, ExitCode.usage);
  }

  const result = readLessonJson(join(lessonDir, 'lesson.json'));
  if (!result.ok) {
    const details = result.issues.map((issue) => `  - ${issue.path || '(文件)'}：${issue.message}`);
    throw new CliError(
      [`${relativeDir}/lesson.json 有问题：`, ...details].join('\n'),
      ExitCode.environment,
    );
  }
  if (result.lesson.id !== lesson.id) {
    throw new CliError(
      `${relativeDir}/lesson.json 的编号是「${result.lesson.id}」，与课程总表的「${lesson.id}」不一致。`,
      ExitCode.environment,
    );
  }

  return {
    lesson,
    meta: result.lesson,
    lessonDir,
    ...resolveLessonPaths(repoRoot, lessonDir, result.lesson),
    workspaceDir: join(workspaceRoot(repoRoot), lesson.id),
  };
}
