import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * 示例只在课程目录的 build/ 里建临时目录，用完删掉
 * @param {(directory: string) => Promise<void>} run
 */
export async function withScratch(run) {
  const build = join(import.meta.dirname, '../build');
  await mkdir(build, { recursive: true });
  const directory = await mkdtemp(join(build, 'example-'));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
