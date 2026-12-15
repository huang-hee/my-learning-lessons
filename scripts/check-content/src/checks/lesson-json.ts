import { existsSync, readdirSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import { expectedStageSlug } from '@mll/curriculum';
import { resolveLessonPaths } from '@mll/lesson-cli';
import { readLessonJson } from '@mll/lesson-cli/lesson-json';
import { listCodeDirs, LESSONS_DIR, strayStageDirs } from '../lesson-files.ts';
import type { CheckIssue, ContentCheck } from '../types.ts';

/**
 * 每个课程目录都对应总表里的一节课，lesson.json 合法且编号、课名与总表一致，
 * 前置课程存在，起始代码、参考答案、判题测试的目录都在；已上线的课程必须有课程目录。
 */
export const lessonJsonCheck: ContentCheck = {
  name: 'lesson.json 与课程总表一致',
  run({ repoRoot, curriculum }) {
    // lessons/ 不存在也照常检查：有已上线的课程，就一定要有课程目录，下面会逐节报出缺失
    const dirs = listCodeDirs(repoRoot) ?? [];
    if (dirs.length === 0 && !curriculum.lessons.some((lesson) => lesson.status === 'published')) {
      return { nothingToCheck: '总表里还没有已上线的课程' };
    }

    const issues: CheckIssue[] = [];
    const bySlug = new Map(curriculum.lessons.map((lesson) => [lesson.slug, lesson]));
    const ids = new Set(curriculum.lessons.map((lesson) => lesson.id));

    for (const name of strayStageDirs(repoRoot)) {
      issues.push({
        location: `${LESSONS_DIR}/${name}`,
        message: '不是阶段目录（应为 stage-<编号> 或 remedial）',
      });
    }

    for (const dir of dirs) {
      const lesson = bySlug.get(dir.slug);
      if (lesson === undefined) {
        issues.push({ location: dir.path, message: `课程总表里没有目录名为「${dir.slug}」的课程` });
        continue;
      }
      const stageSlug = expectedStageSlug(lesson.stage);
      if (dir.stageSlug !== stageSlug) {
        issues.push({
          location: dir.path,
          message: `「${lesson.id}」应放在 ${LESSONS_DIR}/${stageSlug}/ 下`,
        });
      }

      const location = `${dir.path}/lesson.json`;
      const result = readLessonJson(join(dir.absolute, 'lesson.json'));
      if (!result.ok) {
        for (const issue of result.issues) {
          issues.push({
            location: issue.path ? `${location} ${issue.path}` : location,
            message: issue.message,
          });
        }
        continue;
      }
      const meta = result.lesson;
      if (meta.id !== lesson.id) {
        issues.push({
          location: `${location} id`,
          message: `应为「${lesson.id}」，实际为「${meta.id}」`,
        });
      }
      if (meta.title !== lesson.title) {
        issues.push({
          location: `${location} title`,
          message: `应为「${lesson.title}」，实际为「${meta.title}」`,
        });
      }
      meta.prerequisites.forEach((id, index) => {
        if (!ids.has(id)) {
          issues.push({
            location: `${location} prerequisites[${index}]`,
            message: `课程「${id}」不在总表中`,
          });
        } else if (id === lesson.id) {
          issues.push({
            location: `${location} prerequisites[${index}]`,
            message: '不能把自己列为前置课程',
          });
        }
      });

      const paths = resolveLessonPaths(repoRoot, dir.absolute, meta);
      const labels = {
        starterDir: '起始代码',
        solutionDir: '参考答案',
        testsDir: '判题测试',
      } as const;
      meta.steps?.forEach((step, index) => {
        if (!existsSync(join(dir.absolute, step.dir))) {
          issues.push({
            location: `${location} steps[${index}].dir`,
            message: `分步快照目录不存在：${dir.path}/${step.dir}`,
          });
        }
      });
      // 放快照的目录里，没在 steps 里声明的子目录不会被判题核对，容易悄悄过时
      const declared = new Set((meta.steps ?? []).map((step) => posix.normalize(step.dir)));
      const parents = new Set([
        'examples/steps',
        ...[...declared].map((step) => posix.dirname(step)),
      ]);
      for (const parent of parents) {
        const absolute = join(dir.absolute, parent);
        if (!existsSync(absolute)) continue;
        for (const entry of readdirSync(absolute, { withFileTypes: true })) {
          const child = posix.join(parent, entry.name);
          if (entry.isDirectory() && !declared.has(child)) {
            issues.push({
              location: `${dir.path}/${child}`,
              message: '这个分步快照目录没有写进 lesson.json 的 steps，判题不会核对它',
            });
          }
        }
      }
      for (const key of ['starterDir', 'solutionDir', 'testsDir'] as const) {
        if (!existsSync(paths[key])) {
          issues.push({
            location,
            message: `${labels[key]}目录不存在：${relative(repoRoot, paths[key]).split('\\').join('/')}`,
          });
        }
      }
    }

    const present = new Set(dirs.map((dir) => dir.slug));
    for (const lesson of curriculum.lessons) {
      if (lesson.status === 'published' && !present.has(lesson.slug)) {
        issues.push({
          location: `${LESSONS_DIR}/${expectedStageSlug(lesson.stage)}/${lesson.slug}`,
          message: `「${lesson.id} ${lesson.title}」已上线，但没有课程目录`,
        });
      }
    }
    return issues;
  },
};
