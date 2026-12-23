import { cpSync, existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { claimTempDir, releaseTempDir, type LessonLocation } from '@mll/lesson-cli';

/** 复制被测代码时跳过的目录：依赖另外链接，构建产物和缓存重新生成 */
export const SKIPPED_NAMES = new Set([
  'node_modules',
  '.venv',
  '__pycache__',
  '.pytest_cache',
  '.ruff_cache',
  '.mypy_cache',
  'dist',
  'target',
]);

/**
 * 复制一份被测代码到系统临时目录，改写后交给 use，用完删除。
 * 依赖的处理和 `pnpm lesson start` 一致：node_modules 用链接指回课程目录（或参考实现自己的），
 * 所以变体的运行环境和学习者的练习目录相同。
 */
export async function withVariant<T>(
  location: LessonLocation,
  sourceDir: string,
  edit: (dir: string) => void,
  use: (dir: string) => Promise<T>,
): Promise<T> {
  const root = claimTempDir('mll-variant-');
  try {
    // 目录名保持和原来一样：有的工具用目录名当包名
    const dir = join(root, basename(sourceDir));
    mkdirSync(dirname(dir), { recursive: true });
    cpSync(sourceDir, dir, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (source) => source === sourceDir || !SKIPPED_NAMES.has(basename(source)),
    });
    const modules = [sourceDir, location.lessonDir]
      .map((base) => join(base, 'node_modules'))
      .find((path) => existsSync(path));
    if (modules !== undefined) symlinkSync(modules, join(dir, 'node_modules'), 'junction');
    edit(dir);
    return await use(dir);
  } finally {
    releaseTempDir(root);
  }
}
