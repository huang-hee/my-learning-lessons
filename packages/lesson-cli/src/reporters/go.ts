import { readFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { z } from 'zod';
import { describeLabelledFailure } from './labelled-failure.ts';
import type { CaseResult, ReporterAdapter } from './types.ts';

const Cases = z
  .record(z.string().regex(/^Test[A-Z][A-Za-z0-9_]*$/), z.string().trim().min(1))
  .refine((cases) => {
    const names = Object.values(cases);
    return names.length > 0 && new Set(names).size === names.length;
  });

const CaseEntry = z
  .object({
    goName: z
      .string()
      .regex(/^Test[A-Z][A-Za-z0-9_]*$/)
      .optional(),
    name: z.string().trim().min(1),
    description: z.string().trim().min(1).optional(),
    title: z.string().trim().min(1).optional(),
  })
  .refine((item) => item.goName !== undefined || /^Test[A-Z][A-Za-z0-9_]*$/.test(item.name))
  .refine((item) => item.description !== undefined || item.title !== undefined);

const Report = z.object({
  cases: Cases,
  code: z.number().nullable(),
  stdout: z.string(),
  target: z.string(),
});

export type GoReport = z.infer<typeof Report>;

export function parseGoCases(json: string): GoReport['cases'] {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error('tests/cases.json 应为非空的 Go 测试用例清单');
  }
  const mapping = Cases.safeParse(value);
  if (mapping.success) return mapping.data;

  const list = z.array(CaseEntry).min(1).safeParse(value);
  if (!list.success) {
    throw new Error('tests/cases.json 应为非空的 Go 测试函数名到不同要求描述的映射或清单');
  }
  const names = list.data.map((item) => item.goName ?? item.name);
  const descriptions = list.data.map((item) => item.description ?? item.title!);
  if (new Set(names).size !== names.length || new Set(descriptions).size !== descriptions.length) {
    throw new Error('tests/cases.json 中的 Go 测试函数名和要求描述必须分别唯一');
  }
  const cases = Object.fromEntries(
    list.data.map((item) => [item.goName ?? item.name, item.description ?? item.title]),
  );
  const result = Cases.safeParse(cases);
  if (!result.success) {
    throw new Error('tests/cases.json 中的 Go 测试函数名和要求描述必须分别唯一');
  }
  return result.data;
}

interface GoEvent {
  Action?: string;
  Test?: string;
  Output?: string;
}

function decodeEvents(stdout: string): GoEvent[] {
  return stripVTControlCharacters(stdout)
    .split(/\r?\n/)
    .filter((line) => line.startsWith('{'))
    .flatMap((line) => {
      try {
        const value: unknown = JSON.parse(line);
        return typeof value === 'object' && value !== null ? [value] : [];
      } catch {
        return [];
      }
    });
}

function failure(name: string, output: string): CaseResult {
  // testing 给首行加上文件和行号，后续行再多缩进四格。
  const logs = [...output.matchAll(/^( +)\S.*?\.go:\d+: (.*)((?:\n\1 {4}.*)*)/gm)].map(
    ([, indent, head, rest]) => head! + rest!.replaceAll(`\n${indent}    `, '\n'),
  );
  const labelled = logs.map(describeLabelledFailure).findLast((parts) => parts !== undefined);
  const actual = /^panic: .*$/m.exec(output)?.[0] ?? logs.at(-1)?.split('\n')[0];
  const stack = output.trim();
  return {
    name,
    passed: false,
    message: labelled?.message ?? 'Go 测试没有通过，请先修复这条要求。',
    expected: labelled?.expected ?? name,
    actual: labelled?.actual ?? actual ?? '测试没有输出失败原因',
    ...(stack === '' ? {} : { stack }),
  };
}

export function parseGoReport(report: GoReport): CaseResult[] {
  const events = decodeEvents(report.stdout);
  const statuses = new Map<string, 'pass' | 'fail' | 'skip'>();
  const outputs = new Map<string, string>();
  for (const event of events) {
    if (event.Test === undefined || !Object.hasOwn(report.cases, event.Test)) continue;
    if (event.Action === 'output') {
      outputs.set(event.Test, `${outputs.get(event.Test) ?? ''}${event.Output ?? ''}`);
    } else if (event.Action === 'pass' || event.Action === 'fail' || event.Action === 'skip') {
      if (statuses.has(event.Test)) {
        throw new Error(`Go 判题测试与 cases.json 不一致（重复用例 ${event.Test}）`);
      }
      statuses.set(event.Test, event.Action);
    }
  }

  const names = Object.keys(report.cases);
  if (statuses.size !== names.length) {
    if (report.code !== 0) {
      return [
        {
          name: '判题测试没能运行（Go 编译或测试启动）',
          passed: false,
          loadFailed: true,
          message: 'Go 代码没有通过编译，判题测试没有完整启动。',
          actual: report.stdout.trim().slice(-4000),
        },
        ...Object.values(report.cases).map((name) => ({ name, passed: false, skipped: true })),
      ];
    }
    throw new Error(`Go 没有完整执行 cases.json 中列出的 ${names.length} 条要求`);
  }

  return names.map((testName) => {
    const action = statuses.get(testName);
    const name = report.cases[testName]!;
    if (action === 'pass') return { name, passed: true };
    if (action === 'skip') return { name, passed: false, skipped: true };
    return failure(name, outputs.get(testName) ?? '');
  });
}

export const goAdapter: ReporterAdapter = {
  read(reportPath) {
    return parseGoReport(Report.parse(JSON.parse(readFileSync(reportPath, 'utf8'))));
  },
};
