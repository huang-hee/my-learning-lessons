import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { Curriculum } from '@mll/curriculum';
import { loadCurriculum } from '@mll/curriculum/node';
import { lessonDirOf } from '@mll/lesson-cli';
import { parseShard, shardLessons, type Shard } from './check.ts';

/**
 * node scripts/check-lessons/src/webkit-lessons.ts --shard <第几片>/<总片数>
 * 打印这一片里判题要用到 WebKitGTK 的课程编号，没有就什么都不打印。
 * CI 装系统依赖之前用它，见 .github/actions/setup-lessons/action.yml。
 */
const USAGE = '用法：node scripts/check-lessons/src/webkit-lessons.ts --shard <第几片>/<总片数>';

/** tauri 在 Linux 上总要链接 WebKitGTK，用到它的课锁文件里都有这个包 */
const WEBKIT_PACKAGE = /^name = "webkit2gtk-sys"$/m;

/**
 * 这一片的已上线课程里，课目录下有 Cargo.lock 写着 WebKitGTK 的，返回编号。分片和 check:lessons 用同一个函数。
 * 只看课目录：projects/stage12/desktop 的锁文件也写着它，但那里的 tauri 是可选依赖，判题不编译它。
 */
export function webkitLessons(repoRoot: string, curriculum: Curriculum, shard: Shard): string[] {
  const published = curriculum.lessons.filter((lesson) => lesson.status === 'published');
  return shardLessons(published, shard)
    .filter((lesson) => {
      const dir = lessonDirOf(repoRoot, lesson);
      return globSync('**/Cargo.lock', {
        cwd: dir,
        exclude: ['**/node_modules', '**/target'],
      }).some((file) => WEBKIT_PACKAGE.test(readFileSync(join(dir, file), 'utf8')));
    })
    .map((lesson) => lesson.id);
}

if (import.meta.main) {
  let text: string | undefined;
  try {
    text = parseArgs({ options: { shard: { type: 'string' } } }).values.shard;
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    process.exit(2);
  }
  const shard = parseShard(text ?? '');
  if (shard === undefined) {
    console.error(`--shard 应写成「第几片/总片数」，如 2/6；实际为「${text ?? ''}」\n\n${USAGE}`);
    process.exit(2);
  }
  const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
  const ids = webkitLessons(repoRoot, loadCurriculum(), shard);
  if (ids.length > 0) console.log(ids.join('、'));
}
