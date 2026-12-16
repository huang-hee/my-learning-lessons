import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/**
 * 运行学习者测试的配置，由 learner-runner.ts 启动。JUDGE_ROOT 下每个子目录是学习者代码的一份副本，
 * 各自换上了一种实现（正确的或某个错误的），一次运行就把学习者的测试在每种实现上都跑一遍。
 */
const root = process.env['JUDGE_ROOT'];
if (root === undefined)
  throw new Error('缺少环境变量 JUDGE_ROOT：这个配置由 learner-runner.ts 使用');
const lessonDir = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  root,
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { fs: { allow: [root, lessonDir] } },
  test: {
    environment: 'jsdom',
    include: ['*/src/**/*.test.{ts,tsx}'],
    unstubGlobals: true,
    // 单个测试超过 5 秒算失败：正常的测试不到 1 秒，留足余量
    testTimeout: 5_000,
    // 测试里有死循环时只能结束整个进程：用线程而不是子进程跑，结束时不会留下孤儿进程
    pool: 'threads',
    setupFiles: [fileURLToPath(new URL('judge-setup.ts', import.meta.url))],
    reporters: [fileURLToPath(new URL('result-reporter.ts', import.meta.url))],
  },
});
