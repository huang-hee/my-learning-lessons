import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { JudgeOutcome } from '@mll/lesson-cli';
import { isRecord, listProblems, parseChanges, type Changes } from './wrong-cases.ts';

/**
 * 其他正确写法：和参考答案风格不同、同样满足要求的写法，用来验证判题没有把写法写死。
 * 清单在课程目录的 correct/cases.json，写法见 docs/05-课程编写规范.md「其他正确写法」。
 */
export const CORRECT_DIR = 'correct';
export const CORRECT_FILE = `${CORRECT_DIR}/cases.json`;

export interface CorrectCase extends Changes {
  title: string;
}

const CASE_KEYS = new Set(['title', 'edits', 'files']);

/** 读清单；没有这个文件时返回 undefined */
export function readCorrectCases(
  lessonDir: string,
): { cases: CorrectCase[]; problems: string[] } | undefined {
  const path = join(lessonDir, CORRECT_FILE);
  if (!existsSync(path)) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return {
      cases: [],
      problems: [`${CORRECT_FILE} 不是合法的 JSON：${(error as Error).message}`],
    };
  }
  const list = isRecord(data) ? data['cases'] : undefined;
  if (!Array.isArray(list) || list.length === 0) {
    return { cases: [], problems: [`${CORRECT_FILE} 应为 { "cases": [ … ] }，至少一份`] };
  }
  const problems: string[] = [];
  const cases = list.flatMap((value: unknown, index): CorrectCase[] => {
    const label = `第 ${index + 1} 份`;
    if (!isRecord(value)) {
      problems.push(`${label}应为对象`);
      return [];
    }
    const before = problems.length;
    for (const key of Object.keys(value)) {
      if (!CASE_KEYS.has(key)) {
        problems.push(`${label}有不认识的字段「${key}」，可用：${[...CASE_KEYS].join('、')}`);
      }
    }
    const title = value['title'];
    if (typeof title !== 'string' || title === '') {
      problems.push(`${label}要写 title：这种写法和参考答案哪里不同`);
    }
    const changes = parseChanges(value, label, CORRECT_DIR, problems);
    return problems.length > before ? [] : [{ title: title as string, ...changes }];
  });
  problems.push(...listProblems(lessonDir, CORRECT_DIR, cases));
  return { cases, problems };
}

/** 核对一份正确写法的判题结果；全部要求都满足时返回空数组 */
export function correctCaseProblems(title: string, outcome: JudgeOutcome): string[] {
  const label = `「${title}」`;
  switch (outcome.kind) {
    case 'spawn-error':
      return [`${label}没能运行：无法启动 ${outcome.command}（${outcome.reason}）`];
    case 'no-report':
      return [`${label}判题没有跑完：${outcome.reason}`];
    case 'timeout':
      return [`${label}判题超时`];
    case 'completed': {
      const failed = outcome.results.filter((result) => !result.passed);
      if (failed.length > 0) {
        return [
          `${label}是正确的写法，判题却判了不通过。改判题，只检查行为：`,
          ...failed.map(
            ({ name, message, actual }) =>
              `  ✗ ${name}：${[message, actual]
                .filter((part) => part !== undefined)
                .join('；')
                .replaceAll('\n', ' ')}`,
          ),
        ];
      }
      if (outcome.lingered === true) return [`${label}用例都跑完了，进程到总时长还没退出`];
      return outcome.commandExitCode === 0
        ? []
        : [`${label}要求都满足了，判题命令却以 ${String(outcome.commandExitCode)} 退出`];
    }
  }
}
