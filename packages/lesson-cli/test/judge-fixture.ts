import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { JudgeReport } from '../src/reporters/report.ts';

type Files = Record<string, string>;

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
): { report: JudgeReport; code: number | null; output: string } {
  const root = mkdtempSync(join(tmpdir(), '判题 测试-'));
  try {
    const report = join(root, 'report.json');
    if (starter !== undefined) write(join(root, 'starter'), starter);
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL(`../src/${script}`, import.meta.url)),
        write(join(root, '练习'), target),
        tests === undefined ? '--project-tests' : write(join(root, 'tests'), tests),
        report,
        ...options,
      ],
      { encoding: 'utf8', env: { ...process.env, ...env } },
    );
    return {
      report: JSON.parse(readFileSync(report, 'utf8')) as JudgeReport,
      code: result.status,
      output: result.stdout + result.stderr,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
