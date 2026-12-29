import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

export const repoRoot = join(import.meta.dirname, '../../../../..');
/** 依赖和构建结果，不算写出来的代码 */
export const SKIPPED = new Set(['node_modules', '.venv', 'target', 'dist', '__pycache__', '.git']);
const CODE = new Set(['.ts', '.tsx', '.js', '.mjs', '.py', '.rs', '.java', '.go', '.css', '.sql']);

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIPPED.has(entry.name)) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return entry.isFile() && CODE.has(extname(entry.name)) ? [path] : [];
  });
}

export interface LessonDirs {
  dir: string;
  starter: string;
  solution: string;
}

/** 一节课的目录、起始代码和参考答案；没有这节课时返回 undefined */
export function lessonDirs(lesson: string): LessonDirs | undefined {
  const lessons = join(repoRoot, 'lessons');
  const prefix = `${lesson.replace('.', '-').toLowerCase()}-`;
  for (const stage of readdirSync(lessons)) {
    const name = readdirSync(join(lessons, stage)).find((item) => item.startsWith(prefix));
    if (name === undefined) continue;
    const dir = join(lessons, stage, name);
    const { paths = {} } = JSON.parse(readFileSync(join(dir, 'lesson.json'), 'utf8')) as {
      paths?: { starter?: string; solution?: string };
    };
    return {
      dir,
      starter: paths.starter ? join(repoRoot, paths.starter) : join(dir, 'starter'),
      solution: paths.solution ? join(repoRoot, paths.solution) : join(dir, 'solution'),
    };
  }
  return undefined;
}

const HASH_COMMENTS = new Set(['.py', '.sh', '.rb', '.toml', '.yaml', '.yml']);
const TEXT = new Set(['.md', '.txt', '.html', '.json']);

/** 一个文件里写了内容的行，太短的和注释不算 */
export function codeLines(path: string, text: string): string[] {
  const type = extname(path);
  let code = text;
  if (HASH_COMMENTS.has(type)) {
    code = code.replaceAll(/(^|\s)#.*$/gm, '').replaceAll(/^\s*("""|''')[\s\S]*?\1/gm, '');
  } else if (!TEXT.has(type)) {
    code = code.replaceAll(/^\s*\/\*[\s\S]*?\*\//gm, '').replaceAll(/(^|\s)\/\/.*$/gm, '');
    if (type === '.sql') code = code.replaceAll(/(^|\s)--.*$/gm, '');
  }
  return code
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length >= 8);
}

export interface CourseFile {
  path: string;
  lines: string[];
}

/** 一节课给出的全部代码文件；没有这节课时返回 undefined */
export function courseFiles(lesson: string): CourseFile[] | undefined {
  const dirs = lessonDirs(lesson);
  if (dirs === undefined) return undefined;
  // 照着 7.1 的课文写，结果本来就和它的参考答案一样，所以这节课只和起始代码比
  const given =
    lesson === '7.1' ? [dirs.starter] : [dirs.starter, dirs.solution, join(dirs.dir, 'examples')];
  return given
    .filter((path) => existsSync(path))
    .flatMap(walk)
    .map((path) => ({ path, lines: codeLines(path, readFileSync(path, 'utf8')) }));
}
