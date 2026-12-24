import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { JudgeReport } from '../src/reporters/report.ts';

type Files = Record<string, string>;

/**
 * 判一次最多等多久，从启动适配器算起。适配器退化后有几次判题不再结束时，用例到时失败，不会一直挂着。
 * 依赖已在本地时，它和判题命令的默认总限时一样；下载依赖也算在内，要现下载的那一次由调用方另给时限。
 */
const JUDGE_LIMIT_MS = 120_000;
const RUN_UNTIL = fileURLToPath(new URL('./run-until.ts', import.meta.url));

function write(root: string, files: Files): string {
  mkdirSync(root, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
}

/** 用真实的工具链判一次临时课程，返回写出的报告。tests 传 undefined 时用练习自带的测试。 */
export function runJudgeScript(
  script: 'go.ts' | 'java.ts' | 'cargo.ts',
  target: Files,
  tests: Files | undefined,
  options: readonly string[] = [],
  env: NodeJS.ProcessEnv = {},
  /** 起始代码；没给时适配器认为练习里的文件都是学习者写的 */
  starter?: Files,
  limitMs = JUDGE_LIMIT_MS,
): { report: JudgeReport; code: number | null; output: string } {
  const root = mkdtempSync(join(tmpdir(), '判题 测试-'));
  try {
    const report = join(root, 'report.json');
    if (starter !== undefined) write(join(root, 'starter'), starter);
    const result = spawnSync(
      process.execPath,
      [
        RUN_UNTIL,
        String(limitMs),
        fileURLToPath(new URL(`../src/${script}`, import.meta.url)),
        write(join(root, '练习'), target),
        tests === undefined ? '--project-tests' : write(join(root, 'tests'), tests),
        report,
        ...options,
      ],
      { encoding: 'utf8', env: { ...process.env, ...env } },
    );
    if (result.status === 124) {
      const output = (result.stdout + result.stderr).trim().slice(-2000);
      throw new Error(
        `${script} 到 ${limitMs / 1000} 秒还没结束，已连同它启动的进程一起强制结束。它的输出：\n${output || '（没有）'}`,
      );
    }
    return {
      report: JSON.parse(readFileSync(report, 'utf8')) as JudgeReport,
      code: result.status,
      output: result.stdout + result.stderr,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
