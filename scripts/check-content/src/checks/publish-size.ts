import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expectedStageSlug } from '@mll/curriculum';
import type { ContentCheck } from '../types.ts';

export const IMAGES_DIR = 'site/docs/public/images';
export const BUILD_DIR = 'site/doc_build';
export const DOCS_DIR = 'site/docs';
/** 单节课的图片发布文件合计上限（需求「非功能需求 · 体积」） */
export const LESSON_IMAGES_LIMIT = 2 * 1024 * 1024;
/** 发布产物总量上限，GitHub Pages 站点上限是 1 GB，留出余量 */
export const BUILD_LIMIT = 800 * 1024 * 1024;

export function directorySize(dir: string): number {
  return readdirSync(dir, { withFileTypes: true }).reduce((total, entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return total + directorySize(path);
    return entry.isFile() ? total + statSync(path).size : total;
  }, 0);
}

export function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(2)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
}

/** site/docs 下各课 assets/ 里有没有原图（PNG）；有原图才应该有生成的 WebP。 */
export function hasSourceImages(dir: string): boolean {
  if (!existsSync(dir)) return false;
  return readdirSync(dir, { withFileTypes: true }).some((entry) => {
    if (entry.name === 'public' || entry.name === 'node_modules') return false;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return hasSourceImages(path);
    return entry.isFile() && basename(dir) === 'assets' && /\.png$/i.test(entry.name);
  });
}

/**
 * 图片发布文件是构建前生成的 WebP（不进版本库），所以在构建之后检查（pnpm check:size）。
 * 有原图却找不到生成结果时判为失败，不能空过。
 */
export const lessonImagesCheck: ContentCheck = {
  name: '单节课的图片发布文件不超过 2 MB',
  run({ repoRoot, curriculum }) {
    const root = join(repoRoot, IMAGES_DIR);
    if (!existsSync(root)) {
      return hasSourceImages(join(repoRoot, DOCS_DIR))
        ? [
            {
              location: IMAGES_DIR,
              message: '课文里有图片，但还没有生成发布文件：先运行 pnpm build',
            },
          ]
        : [];
    }
    const issues = [];
    for (const lesson of curriculum.lessons) {
      const relative = `${IMAGES_DIR}/${expectedStageSlug(lesson.stage)}/${lesson.slug}`;
      const dir = join(repoRoot, relative);
      if (!existsSync(dir)) {
        // 这节课有原图却没有生成结果：图片生成漏掉了它，体积也就没检查到
        const source = join(repoRoot, DOCS_DIR, expectedStageSlug(lesson.stage), lesson.slug);
        if (hasSourceImages(source)) {
          issues.push({
            location: relative,
            message: `「${lesson.id}」的课文里有图片，但没有生成发布文件：先运行 pnpm build`,
          });
        }
        continue;
      }
      const size = directorySize(dir);
      if (size > LESSON_IMAGES_LIMIT) {
        issues.push({
          location: relative,
          message: `「${lesson.id}」的图片合计 ${formatSize(size)}，超过 ${formatSize(LESSON_IMAGES_LIMIT)}：减少图片数量或压缩原图`,
        });
      }
    }
    return issues;
  },
};

export const buildSizeCheck: ContentCheck = {
  name: '站点发布产物不超过 800 MB',
  run({ repoRoot }) {
    const dir = join(repoRoot, BUILD_DIR);
    if (!existsSync(dir)) {
      return [{ location: BUILD_DIR, message: '没有构建产物：先运行 pnpm build' }];
    }
    const size = directorySize(dir);
    if (size === 0) {
      return [{ location: BUILD_DIR, message: '构建产物是空的：pnpm build 可能没有成功' }];
    }
    return size > BUILD_LIMIT
      ? [
          {
            location: BUILD_DIR,
            message: `产物共 ${formatSize(size)}，超过 ${formatSize(BUILD_LIMIT)}`,
          },
        ]
      : [];
  },
};
