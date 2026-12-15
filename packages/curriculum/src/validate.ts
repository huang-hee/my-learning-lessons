import { z } from 'zod';
import { CurriculumSchema, REMEDIAL_STAGE_ID, type Curriculum } from './schema.ts';

export interface CurriculumIssue {
  /** 出错位置，如 `lessons[12].slug`；整份文件的问题为空字符串。 */
  path: string;
  message: string;
}

export type CurriculumValidationResult =
  { ok: true; curriculum: Curriculum } | { ok: false; issues: CurriculumIssue[] };

/** 阶段目录名的约定：主线阶段为 `stage-<id>`，补课组为 `remedial`。 */
export function expectedStageSlug(stageId: string): string {
  return stageId === REMEDIAL_STAGE_ID ? 'remedial' : `stage-${stageId}`;
}

/** 课程目录名的编号前缀：点换成连字符并转小写，如 `1.7` → `1-7-`、`R.1` → `r-1-`。 */
export function lessonSlugPrefix(lessonId: string): string {
  return `${lessonId.replace('.', '-').toLowerCase()}-`;
}

/**
 * 校验课程总表：先按 Schema 校验字段，再校验跨字段的约束（唯一、引用、编号连续、顺序）。
 * Schema 不通过时不做跨字段校验，因为那些规则依赖字段类型正确。
 */
export function validateCurriculum(data: unknown): CurriculumValidationResult {
  const parsed = CurriculumSchema.safeParse(data, { error: z.locales.zhCN().localeError });
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((issue) => ({
        path: formatPath(issue.path),
        message: issue.message,
      })),
    };
  }

  const issues = checkCrossFieldRules(parsed.data);
  return issues.length > 0 ? { ok: false, issues } : { ok: true, curriculum: parsed.data };
}

function checkCrossFieldRules(curriculum: Curriculum): CurriculumIssue[] {
  const issues: CurriculumIssue[] = [];
  const report = (path: string, message: string) => issues.push({ path, message });

  const stageIds = new Set<string>();
  curriculum.stages.forEach((stage, index) => {
    const path = `stages[${index}]`;
    if (stageIds.has(stage.id)) report(`${path}.id`, `阶段 id「${stage.id}」重复`);
    stageIds.add(stage.id);

    const slug = expectedStageSlug(stage.id);
    if (stage.slug !== slug) report(`${path}.slug`, `应为「${slug}」，实际为「${stage.slug}」`);

    const optional = stage.id === REMEDIAL_STAGE_ID;
    if (stage.optional !== optional) {
      report(`${path}.optional`, optional ? '补课组应为 true' : '主线阶段应为 false');
    }
  });

  const milestoneIds = new Set<string>();
  curriculum.milestones.forEach((milestone, index) => {
    const path = `milestones[${index}]`;
    if (milestoneIds.has(milestone.id)) report(`${path}.id`, `里程碑 id「${milestone.id}」重复`);
    milestoneIds.add(milestone.id);
    if (!stageIds.has(milestone.afterStage)) {
      report(`${path}.afterStage`, `阶段「${milestone.afterStage}」不存在`);
    }
  });

  const lessonIds = new Set<string>();
  const slugs = new Map<string, string>();
  curriculum.lessons.forEach((lesson, index) => {
    const path = `lessons[${index}]`;
    if (lessonIds.has(lesson.id)) report(`${path}.id`, `编号「${lesson.id}」重复`);
    lessonIds.add(lesson.id);

    const sameSlug = slugs.get(lesson.slug);
    if (sameSlug !== undefined) {
      report(`${path}.slug`, `「${lesson.slug}」与 ${sameSlug} 重复`);
    } else {
      slugs.set(lesson.slug, lesson.id);
    }

    const stageOfId = lesson.id.slice(0, lesson.id.indexOf('.'));
    if (!stageIds.has(lesson.stage)) {
      report(`${path}.stage`, `阶段「${lesson.stage}」不存在`);
    } else if (lesson.stage !== stageOfId) {
      report(`${path}.stage`, `编号「${lesson.id}」应属于阶段「${stageOfId}」`);
    }

    const prefix = lessonSlugPrefix(lesson.id);
    if (!lesson.slug.startsWith(prefix) || lesson.slug.length === prefix.length) {
      report(`${path}.slug`, `应以「${prefix}」开头并带英文短名，实际为「${lesson.slug}」`);
    }
  });

  if (issues.length === 0) issues.push(...checkLessonOrder(curriculum));
  return issues;
}

/**
 * 课程按阶段顺序分组排列，组内序号从 1 连续递增。
 * 上一节 / 下一节、侧边栏都直接取数组相邻项，顺序错了页面会跳着走。
 */
function checkLessonOrder(curriculum: Curriculum): CurriculumIssue[] {
  const issues: CurriculumIssue[] = [];
  const stageOrder = curriculum.stages.map((stage) => stage.id);
  // 从 -1 开始，第一节课也走「进入新阶段」的分支，第一个阶段没课时同样能报出来
  let stageCursor = -1;
  let expectedSeq = 1;

  curriculum.lessons.forEach((lesson, index) => {
    const path = `lessons[${index}].id`;
    const seq = Number(lesson.id.slice(lesson.id.indexOf('.') + 1));

    if (lesson.stage !== stageOrder[stageCursor]) {
      const next = stageOrder.indexOf(lesson.stage, stageCursor + 1);
      if (next === -1) {
        issues.push({ path, message: `「${lesson.id}」的位置不符合阶段顺序` });
        return;
      }
      for (let skipped = stageCursor + 1; skipped < next; skipped += 1) {
        issues.push({ path, message: `阶段「${stageOrder[skipped]}」没有课程` });
      }
      stageCursor = next;
      expectedSeq = 1;
    }

    if (seq !== expectedSeq) {
      const expectedId = `${lesson.stage}.${expectedSeq}`;
      issues.push({
        path,
        message: `编号不连续：这里应为「${expectedId}」，实际为「${lesson.id}」`,
      });
    }
    expectedSeq = seq + 1;
  });

  for (let missing = stageCursor + 1; missing < stageOrder.length; missing += 1) {
    issues.push({ path: 'lessons', message: `阶段「${stageOrder[missing]}」没有课程` });
  }
  return issues;
}

function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((result, key) => {
    if (typeof key === 'number') return `${result}[${key}]`;
    const name = String(key);
    return result === '' ? name : `${result}.${name}`;
  }, '');
}
