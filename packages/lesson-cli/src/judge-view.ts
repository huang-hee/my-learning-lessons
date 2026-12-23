import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CaseResult } from './reporters/index.ts';

/**
 * 判题结果的整理：按步分组、合并相同的失败说明、认出「代码一运行就报错」。
 * 只决定给学习者看什么，不改变判题结论。
 */

/** 同一段说明至少在这么多条要求里出现，才合并成一段显示 */
export const SAME_REASON_THRESHOLD = 3;

const STEP_PREFIX = /^第\s*(\d+)\s*步\s*/;

export interface StepGroup {
  /** 不以「第 N 步」开头的要求（如起始代码已提供的部分）归到 0 */
  step: number;
  label: string;
  results: CaseResult[];
}

/** 用例名以「第 N 步」开头的课程按步分组；一条都没有时返回 undefined，按原样显示。 */
export function groupBySteps(results: readonly CaseResult[]): StepGroup[] | undefined {
  if (!results.some((result) => STEP_PREFIX.test(result.name))) return undefined;
  const groups = new Map<number, CaseResult[]>();
  for (const result of results) {
    const step = Number(STEP_PREFIX.exec(result.name)?.[1] ?? 0);
    groups.set(step, [...(groups.get(step) ?? []), result]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([step, members]) => ({ step, label: stepLabel(step, members), results: members }));
}

/** 「第 2 步 发起任务 > …」取出「第 2 步 发起任务」；同一步有几组标题时用顿号连起来。 */
function stepLabel(step: number, results: readonly CaseResult[]): string {
  const titles = new Set(
    results.map((result) => {
      const suite = result.name.split(' > ')[0] ?? result.name;
      return suite.replace(STEP_PREFIX, '').split('：')[0]!.trim();
    }),
  );
  const joined = [...titles].filter((title) => title !== '').join('、');
  return step === 0 ? joined || '其他要求' : `第 ${step} 步 ${joined}`.trim();
}

/** 失败说明的比较键：说明、期望值、实际值都相同才算同一段。 */
function reasonKey(result: CaseResult, loose = false): string {
  const message = loose ? normalizeVolatile(result.message ?? '') : (result.message ?? '');
  return [message, result.expected ?? '', result.actual ?? ''].join('\u0000');
}

/** 每次运行都会变的数字（端口、进程号）不影响「是不是同一段说明」 */
function normalizeVolatile(text: string): string {
  return text.replace(/\d+/g, '#');
}

export interface ReasonGroup {
  results: CaseResult[];
}

/** 把没满足的要求按说明分组，保持第一次出现的顺序。 */
export function groupByReason(failed: readonly CaseResult[], loose = false): ReasonGroup[] {
  const groups = new Map<string, CaseResult[]>();
  for (const result of failed) {
    const key = reasonKey(result, loose);
    groups.set(key, [...(groups.get(key) ?? []), result]);
  }
  return [...groups.values()].map((results) => ({ results }));
}

export interface CrashInfo {
  /** 错误类型，如 ReferenceError、NameError、SyntaxError */
  type: string;
  /** 错误那一行，如「NameError: name 'asyncio' is not defined」 */
  headline: string;
  /** 学习者代码里出错的位置，如「workspace/3.9/fetcher.py 第 62 行」 */
  location?: string;
}

// 断言失败是「要求没满足」，不是代码出错；等待超时没有出错的位置，说明里写了在等什么
const NOT_A_CRASH = new Set(['AssertionError', 'TimeoutError']);

/** 从说明和堆栈里认出抛出的错误类型和那一行。 */
export function findCrash(
  result: CaseResult,
  dirs: { lessonDir: string; targetDir: string; repoRoot: string },
): CrashInfo | undefined {
  const texts = [result.message ?? '', result.stack ?? ''];
  let type: string | undefined;
  let headline: string | undefined;
  for (const text of texts) {
    for (const line of text.split('\n')) {
      const match = /^\s*(?:E\s+)?([A-Z][A-Za-z]*(?:Error|Exception))(?::\s*(.*))?$/.exec(line);
      if (match !== null && !NOT_A_CRASH.has(match[1]!)) {
        type = match[1]!;
        headline = match[2] === undefined ? type : `${type}: ${match[2]}`;
        break;
      }
    }
    if (type !== undefined) break;
  }
  if (type === undefined || headline === undefined) return undefined;
  // 说明里只有错误信息、没有类型时（如 Vitest 的「x is not defined」），用带类型的那一行
  const location = findLocation(texts.join('\n'), dirs);
  return { type, headline, ...(location === undefined ? {} : { location }) };
}

/** 在文本里找第一个落在学习者代码目录里的「文件 + 行号」。 */
function findLocation(
  text: string,
  { lessonDir, targetDir, repoRoot }: { lessonDir: string; targetDir: string; repoRoot: string },
): string | undefined {
  const target = realOrSelf(targetDir);
  const candidates: { file: string; line: string; index: number }[] = [];
  // Python 的回溯：File "/…/fetcher.py", line 70
  for (const match of text.matchAll(/File "([^"]+)", line (\d+)/g)) {
    candidates.push({ file: match[1]!, line: match[2]!, index: match.index });
  }
  // pytest 的简短位置：/…/fetcher.py:62: NameError；Node、Vitest：…/useChatStream.ts:53:15
  for (const match of text.matchAll(
    /((?:file:\/\/)?[^\s()'"`]+\.(?:py|[cm]?[jt]sx?)):(\d+)(?::\d+)?/g,
  )) {
    candidates.push({ file: match[1]!, line: match[2]!, index: match.index });
  }
  candidates.sort((a, b) => a.index - b.index);
  for (const { file, line } of candidates) {
    const path = file.startsWith('file://') ? fileURLToPath(file) : file;
    const absolute = isAbsolute(path) ? path : resolve(lessonDir, path);
    const real = realOrSelf(absolute);
    if (real === target || real.startsWith(`${target}${sep}`)) {
      const shown = relative(realOrSelf(repoRoot), real).split(sep).join('/');
      return `${shown} 第 ${line} 行`;
    }
  }
  return undefined;
}

function realOrSelf(path: string): string {
  if (existsSync(path)) {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  }
  // macOS 的临时目录常通过 /var -> /private/var 符号链接访问。错误位置对应的
  // 文件通常还不存在，先解析已有父目录，再把不存在的后缀接回去，避免相对路径出现一串 ../。
  const suffix: string[] = [];
  let current = path;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return path;
    suffix.unshift(basename(current));
    current = parent;
  }
  try {
    return join(realpathSync(current), ...suffix);
  } catch {
    return path;
  }
}
