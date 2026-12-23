import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectedStageSlug, type Curriculum, type Lesson } from '@mll/curriculum';
import { format, resolveConfig } from 'prettier';

export const TEMPLATES = ['node-ts', 'react', 'python', 'rust', 'java', 'go'] as const;
export type TemplateName = (typeof TEMPLATES)[number];

const TEMPLATE_ROOT = fileURLToPath(new URL('../templates/', import.meta.url));
// 生成到哪里都按仓库的 Prettier 配置格式化（单测生成在临时目录，向上找不到这个文件）
const PRETTIER_CONFIG = fileURLToPath(new URL('../../../.prettierrc.json', import.meta.url));

/** 用法错误或拒绝执行的原因，给使用者看的中文说明 */
export class NewLessonError extends Error {}

export interface CreateLessonOptions {
  repoRoot: string;
  curriculum: Curriculum;
  /** 课程编号，如 1.9、R.1（r.1 也认） */
  id: string;
  template: TemplateName;
  /** python 模板生成后运行 uv lock 生成锁文件；单测里关掉 */
  lockPython?: boolean;
}

export interface CreatedLesson {
  lesson: Lesson;
  /** 课程目录，相对仓库根 */
  dir: string;
  /** 生成的文件，相对课程目录 */
  files: string[];
}

export function findLesson(curriculum: Curriculum, id: string): Lesson {
  const normalized = id.trim().replace(/^r\./, 'R.');
  const lesson = curriculum.lessons.find((candidate) => candidate.id === normalized);
  if (lesson === undefined) throw new NewLessonError(`课程总表里没有编号为「${id}」的课程`);
  return lesson;
}

/** 按总表生成课程目录。目录已存在时拒绝，不覆盖任何文件。 */
export async function createLesson(options: CreateLessonOptions): Promise<CreatedLesson> {
  if (!TEMPLATES.includes(options.template)) {
    throw new NewLessonError(`不认识的模板「${options.template}」，可用：${TEMPLATES.join('、')}`);
  }
  const lesson = findLesson(options.curriculum, options.id);
  const dir = join('lessons', expectedStageSlug(lesson.stage), lesson.slug);
  const target = join(options.repoRoot, dir);
  if (existsSync(target)) {
    throw new NewLessonError(
      `${dir.split('\\').join('/')} 已经存在，没有覆盖；要重新生成，先确认里面没有要保留的内容再自己删除`,
    );
  }

  const values: Record<string, string> = {
    id: lesson.id,
    title: lesson.title,
    slug: lesson.slug,
    packageName: `@mll/lesson-${lesson.slug}`,
    cargoPackageName: `lesson-${lesson.slug}`,
    goModule: `lesson/${lesson.slug}`,
    rustCrateName: `lesson_${lesson.slug.replaceAll('-', '_')}`,
  };
  const templateDir = join(TEMPLATE_ROOT, options.template);
  const files = listTemplates(templateDir);
  // 先写到临时目录，全部成功后再改名，中途出错不留下半成品
  const staging = `${target}.tmp-${process.pid}`;
  mkdirSync(staging, { recursive: true });
  try {
    for (const file of files) {
      const output = join(staging, file);
      mkdirSync(dirname(output), { recursive: true });
      const text = fill(readFileSync(join(templateDir, `${file}.tpl`), 'utf8'), values);
      writeFileSync(output, await formatted(join(target, file), text));
    }
    renameSync(staging, target);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  if (options.template === 'python' && options.lockPython !== false) lockPython(target);
  return { lesson, dir: dir.split('\\').join('/'), files };
}

function listTemplates(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? listTemplates(join(dir, entry.name), `${prefix}${entry.name}/`)
        : entry.name.endsWith('.tpl')
          ? [`${prefix}${entry.name.slice(0, -'.tpl'.length)}`]
          : [],
    )
    .sort();
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`模板里有不认识的占位符 ${match}`);
    return value;
  });
}

/** 生成的文件直接符合仓库的 Prettier 规则；Python、Rust、Go、Java 和 Maven 文件按模板原样写出 */
async function formatted(path: string, text: string): Promise<string> {
  if (/\.(py|toml|rs|java|xml|go|mod)$/.test(path) || path.endsWith('Cargo.lock')) return text;
  const config = (await resolveConfig(path, { config: PRETTIER_CONFIG })) ?? {};
  return format(text, { ...config, filepath: path });
}

function lockPython(dir: string): void {
  const result = spawnSync('uv', ['lock', '--project', dir], { stdio: 'inherit' });
  if (result.error !== undefined || result.status !== 0) {
    throw new NewLessonError(
      `课程目录已生成，但 uv lock 没有成功；处理好之后手动运行：uv lock --project ${relative(process.cwd(), dir)}`,
    );
  }
}
