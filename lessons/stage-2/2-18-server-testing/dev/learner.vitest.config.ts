import { readFileSync, rmSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import type { Plan } from './learner-runner.ts';
import { applyPatches, MUTANTS } from './mutants.ts';
import ResultReporter from './result-reporter.ts';

/**
 * 运行学习者测试的配置，由 learner-runner.ts 启动。JUDGE_ROOT 下每个子目录是学习者代码的一份副本。
 * 运行计划（哪个目录换上哪个错误实现、按什么顺序跑）读完就删掉，学习者的测试在工作线程里读不到它。
 */
const root = process.env['JUDGE_ROOT'];
if (root === undefined)
  throw new Error('缺少环境变量 JUDGE_ROOT：这个配置由 learner-runner.ts 使用');

/**
 * 每个 project 会把这个配置文件再加载一遍。第一次加载时读出计划、删掉文件，存在主进程的全局对象上；
 * 跑测试的工作线程有自己的全局对象，拿不到它
 */
const saved = globalThis as { judgePlan?: Plan };
saved.judgePlan ??= (() => {
  const planFile = process.env['JUDGE_PLAN'];
  if (planFile === undefined)
    throw new Error('缺少环境变量 JUDGE_PLAN：这个配置由 learner-runner.ts 使用');
  const plan = JSON.parse(readFileSync(planFile, 'utf8')) as Plan;
  rmSync(planFile, { force: true });
  delete process.env['JUDGE_PLAN'];
  return plan;
})();
const plan = saved.judgePlan;

const lessonDir = fileURLToPath(new URL('..', import.meta.url));
const referenceSrc = join(lessonDir, 'solution', 'src');

// region swap
/**
 * 加载被测代码时换上错误的实现：磁盘上每份副本都是正确的源码，只有加载进测试的模块被改了一处。
 * 带查询参数的加载（如 ?raw 读源码文本）不改。
 */
function swapImplementation(): Plugin {
  return {
    name: 'judge-swap-implementation',
    enforce: 'pre',
    load(id) {
      if (!id.startsWith(root!) || id.includes('?')) return null;
      const [dir = '', ...rest] = relative(root!, id).split(sep);
      const mutant = MUTANTS.find((item) => item.id === plan.mutants[dir]);
      if (mutant === undefined || rest.join('/') !== `src/${mutant.file}`) return null;
      return applyPatches(readFileSync(join(referenceSrc, mutant.file), 'utf8'), mutant);
    },
  };
}
// endregion swap

const project = (dirs: readonly string[], extra: object = {}) => ({
  extends: true as const,
  test: {
    name: `p${Math.random().toString(36).slice(2, 8)}`,
    root,
    include: dirs.map((dir) => `${dir}/**/*.test.ts`),
    exclude: ['**/node_modules/**'],
    ...extra,
  },
});

export default defineConfig({
  root,
  plugins: [swapImplementation()],
  server: { fs: { allow: [root, lessonDir] } },
  test: {
    environment: 'node',
    // 单个测试超过 15 秒算失败：正常的测试不到 1 秒，几遍同时跑、线上机器慢几倍也够
    testTimeout: 15_000,
    // 学习者在 beforeAll 里起库时忘了给限时也不至于失败：判题给的库是现成的，建一个新库很快
    hookTimeout: 60_000,
    // 测试里有死循环时只能结束整个进程：用线程而不是子进程跑，结束时不会留下孤儿进程
    pool: 'threads',
    maxWorkers: plan.maxWorkers,
    sequence: { seed: 2018 },
    setupFiles: [fileURLToPath(new URL('judge-setup.ts', import.meta.url))],
    reporters: [new ResultReporter(plan.results)],
    projects: [
      project(plan.normal),
      ...(plan.reverse.length > 0
        ? [
            project(plan.reverse, {
              runner: fileURLToPath(new URL('reverse-runner.ts', import.meta.url)),
            }),
          ]
        : []),
      ...(plan.shuffle.length > 0
        ? [project(plan.shuffle, { sequence: { shuffle: { tests: true } } })]
        : []),
    ],
  },
});
