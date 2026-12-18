import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';

const target = resolve(process.env.LESSON_TARGET ?? join(import.meta.dirname, '../solution'));
const staging = await mkdtemp(join(tmpdir(), 'mll-policy-desk-'));

try {
  await build({
    configFile: join(import.meta.dirname, 'vite.config.ts'),
    root: target,
    build: { outDir: join(staging, 'page'), emptyOutDir: false },
  });
  await cp(join(target, 'desktop'), staging, { recursive: true });
  await mkdir(join(staging, 'local'));
  await writeFile(
    join(staging, 'local', 'expense-policy-v2.md'),
    '# 差旅与报销 🧳\n\n## 住宿标准（TRAVEL-07）\n住宿每晚最高报销 650 元。\n',
    { flag: 'wx' },
  );
  if (!process.argv.includes('--build-only')) await launch();
} finally {
  await rm(staging, { recursive: true, force: true, maxRetries: 3 });
}

async function launch() {
  const cacheName = 'electron_config_cache';
  process.env[cacheName] ??= join(staging, 'electron-cache');
  const { default: executable } = await import('electron');
  const child = spawn(executable, [join(staging, 'main.mjs')], { stdio: 'inherit' });
  const stop = () => child.kill();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const code = await new Promise((resolveExit, reject) => {
      child.once('error', reject);
      child.once('close', resolveExit);
    });
    process.exitCode = code ?? 1;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
