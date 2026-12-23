import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { requireElectron } from './electron-runtime.mjs';

const buildOnly = process.argv.includes('--build-only');
// 先查运行时再构建：缺了就立刻退出
const executable = buildOnly ? undefined : requireElectron();

const lesson = join(import.meta.dirname, '..');
const target = resolve(process.env.LESSON_TARGET ?? join(lesson, 'solution'));
await mkdir(join(lesson, 'build'), { recursive: true });
const staging = await mkdtemp(join(lesson, 'build', 'desktop-'));

try {
  await build({
    configFile: join(import.meta.dirname, 'vite.config.ts'),
    root: target,
    build: { outDir: join(staging, 'page'), emptyOutDir: false },
  });
  await cp(join(target, 'desktop'), staging, { recursive: true });
  await writeSample(join(staging, '示例', '差旅资料'));
  if (executable) await launch(executable);
} finally {
  await rm(staging, { recursive: true, force: true, maxRetries: 3 });
}

/** @param {string} folder */
async function writeSample(folder) {
  await mkdir(join(folder, 'policies'), { recursive: true });
  await writeFile(
    join(folder, 'policies', 'expense-policy-v2.md'),
    '# 差旅与报销 🧳\n\n## 住宿标准（TRAVEL-07）\n住宿每晚最高报销 650 元。\n',
  );
}

/** @param {string} program */
async function launch(program) {
  const child = spawn(program, [join(staging, 'main.mjs')], {
    stdio: 'inherit',
    env: { ...process.env, MLL_SAMPLE_FOLDER: join(staging, '示例', '差旅资料') },
  });
  const stop = () => child.kill();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    process.exitCode = await new Promise((resolveExit, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolveExit(code ?? 1));
    });
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
