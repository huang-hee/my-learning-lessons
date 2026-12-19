import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { z } from 'zod';
import type { CaseResult, ReporterAdapter } from './types.ts';

const Cases = z
  .record(z.string().regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/), z.string().trim().min(1))
  .refine((cases) => {
    const names = Object.values(cases);
    return names.length > 0 && new Set(names).size === names.length;
  });

const Report = z.object({
  cases: Cases,
  code: z.number().nullable(),
  stdout: z.string(),
  target: z.string(),
  stage: z.string(),
});

export type CargoReport = z.infer<typeof Report>;

export function parseCargoCases(json: string): CargoReport['cases'] {
  const result = Cases.safeParse(JSON.parse(json));
  if (!result.success) {
    throw new Error('tests/cases.json 应为非空的 snake_case 函数名到不同要求描述的映射');
  }
  return result.data;
}

const TestArtifact = z.object({
  reason: z.literal('compiler-artifact'),
  manifest_path: z.string(),
  target: z.object({ name: z.literal('grade'), src_path: z.string(), kind: z.array(z.string()) }),
  profile: z.object({ test: z.literal(true) }),
  executable: z.string(),
  fresh: z.boolean(),
});

const Span = z.object({
  file_name: z.string(),
  line_start: z.number(),
  column_start: z.number(),
  is_primary: z.boolean(),
  label: z.string().nullable(),
});

const Diagnostic = z.object({
  reason: z.literal('compiler-message'),
  message: z.object({
    level: z.string(),
    message: z.string(),
    code: z.object({ code: z.string() }).nullable(),
    rendered: z.string().nullable(),
    spans: z.array(Span),
    children: z.array(z.object({ level: z.string(), spans: z.array(Span) })).optional(),
  }),
});

interface CargoOutput {
  messages: unknown[];
  buildFailed: boolean;
  testOutput: string;
  raw: string;
}

export function decodeCargoOutput(stdout: string): CargoOutput {
  const messages: unknown[] = [];
  const testLines: string[] = [];
  const rawLines: string[] = [];
  let compiling = true;
  let buildFailed = false;
  for (const line of stripVTControlCharacters(stdout).split(/\r?\n/)) {
    if (compiling && line.startsWith('{')) {
      try {
        const message: unknown = JSON.parse(line);
        messages.push(message);
        const diagnostic = Diagnostic.safeParse(message);
        if (diagnostic.success && diagnostic.data.message.rendered) {
          rawLines.push(diagnostic.data.message.rendered.trimEnd());
        }
        if (
          typeof message === 'object' &&
          message !== null &&
          'reason' in message &&
          message.reason === 'build-finished'
        ) {
          compiling = false;
          buildFailed = 'success' in message && message.success === false;
        }
        continue;
      } catch {
        // 编译阶段也可能混入文本，保留在原始输出里。
      }
    }
    if (!compiling) testLines.push(line);
    rawLines.push(line);
  }
  return { messages, buildFailed, testOutput: testLines.join('\n'), raw: rawLines.join('\n') };
}

function loadFailure(report: CargoReport, output: CargoOutput): CaseResult[] {
  const diagnostics = output.messages.flatMap((message) => {
    const parsed = Diagnostic.safeParse(message);
    return parsed.success && parsed.data.message.level === 'error' ? [parsed.data.message] : [];
  });
  function localSpans(diagnostic: (typeof diagnostics)[number], spans: z.infer<typeof Span>[]) {
    return spans
      .filter((span) => span.is_primary)
      .flatMap((span) => {
        const file = relative(report.stage, resolve(report.stage, span.file_name));
        if (isAbsolute(file) || file.startsWith(`..${sep}`) || file === '..') return [];
        return [{ diagnostic, span, file }];
      });
  }
  const errors = diagnostics.flatMap((diagnostic) => localSpans(diagnostic, diagnostic.spans));
  const isExercise = ({ file }: { file: string }) => file.split(sep)[0] !== 'tests';
  // 跨 crate 引用私有项时，主位置在判题的 use 处，定义位置在 rustc 的附注中。
  const own =
    errors.find(isExercise) ??
    errors
      .filter(({ diagnostic }) => diagnostic.code?.code === 'E0603')
      .flatMap(({ diagnostic }) =>
        (diagnostic.children ?? [])
          .filter(({ level }) => level === 'note')
          .flatMap(({ spans }) => localSpans(diagnostic, spans)),
      )
      .find(isExercise);
  if (own === undefined) {
    const testError = errors[0];
    if (testError !== undefined) {
      const { file, span, diagnostic } = testError;
      throw new Error(
        `编译判题代码失败（${file}:${span.line_start}:${span.column_start}）：${diagnostic.message}。请先核对练习需公开的接口、参数类型和 trait 约束`,
      );
    }
    if (output.buildFailed) throw new Error('Cargo 编译失败，编译器没有标出练习或判题文件中的位置');
    throw new Error('Cargo 未编译出 tests/grade.rs 的原生测试入口');
  }
  const { file, span, diagnostic } = own;
  const detail = [diagnostic.code?.code, diagnostic.message].filter(Boolean).join(' ');
  return [
    {
      name: '判题测试没能运行（Cargo 编译）',
      passed: false,
      loadFailed: true,
      message: '练习代码没有通过编译。先打开下面的文件，按编译器标出的原因修改。',
      expected: '练习代码能够编译，Cargo 可以开始运行判题测试',
      actual: `${resolve(report.target, file)}:${span.line_start}:${span.column_start}\n${detail}${span.label ? `\n${span.label}` : ''}`,
      stack: diagnostics
        .map(({ rendered, message }) => rendered ?? message)
        .join('\n')
        .trim(),
    },
    ...Object.values(report.cases).map((name) => ({ name, passed: false, skipped: true })),
  ];
}

function failedCase(name: string, block: string): CaseResult {
  // catch_unwind 会保留原始 panic。判题随后给出的三段提示比原始异常更能说明任务。
  const panics = [...block.matchAll(/^thread .* panicked at ([^\n]+):\n/gm)];
  const reasons = panics.map((panic, index) =>
    block
      .slice(panic.index + panic[0].length, panics[index + 1]?.index)
      .split(/\n(?:stack backtrace:|note: (?:run|Some details|Some frames))/)[0]!
      .trim(),
  );
  const labelled = (reasons.length === 0 ? [block] : reasons)
    .map((reason) => /^([\s\S]+?)\n期望[：:] ?([\s\S]*?)\n实际[：:] ?([\s\S]*)$/.exec(reason))
    .findLast((parts) => parts !== null);
  return {
    name,
    passed: false,
    message: labelled?.[1]?.trim() ?? '运行这条要求时发生错误，请检查最先出错的位置。',
    expected: labelled?.[2]?.trimEnd().replace(/^\n/, '') ?? name,
    actual:
      labelled?.[3]?.trimEnd().replace(/^\n/, '') ??
      (panics[0] ? `${panics[0][1]}\n${reasons[0]}` : '测试没有正常完成'),
    ...(block === '' ? {} : { stack: block }),
  };
}

function readTestResults(report: CargoReport, testOutput: string): CaseResult[] {
  const start = /^running (\d+) tests?$/gm;
  const end =
    /^test result: (ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored; (\d+) measured; (\d+) filtered out; finished in [\d.]+s$/gm;
  const [run, ...otherRuns] = testOutput.matchAll(start);
  const [summary, ...otherSummaries] = testOutput.matchAll(end);
  const count = Object.keys(report.cases).length;
  if (
    run === undefined ||
    summary === undefined ||
    otherRuns.length !== 0 ||
    otherSummaries.length !== 0 ||
    Number(run[1]) !== count ||
    summary.slice(4, 7).some((value) => value !== '0') ||
    (report.code === 0) !== (summary[1] === 'ok') ||
    report.code === null ||
    run.index >= summary.index
  ) {
    throw new Error(`Cargo 没有完整执行 cases.json 中列出的 ${count} 条要求`);
  }

  const body = testOutput.slice(run.index + run[0].length, summary.index);
  const failures = body.indexOf('\nfailures:\n');
  const statuses = new Map<string, boolean>();
  const statusLines = failures === -1 ? body : body.slice(0, failures);
  for (const [, id = '', status] of statusLines.matchAll(/^test (\S+) \.\.\. (ok|FAILED)$/gm)) {
    if (!Object.hasOwn(report.cases, id) || statuses.has(id)) {
      throw new Error(`判题测试与 cases.json 不一致（多出或重复用例 ${id}）`);
    }
    statuses.set(id, status === 'ok');
  }
  const passed = [...statuses.values()].filter(Boolean).length;
  if (
    statuses.size !== count ||
    passed !== Number(summary[2]) ||
    count - passed !== Number(summary[3])
  ) {
    throw new Error('判题测试与 cases.json 不一致，存在缺失、忽略或未完成的用例');
  }

  const blocks = new Map<string, string>();
  const failureOutput = failures < 0 ? '' : body.slice(failures + '\nfailures:\n'.length);
  const sections = failureOutput.split(/^---- (\S+) stdout ----\n/gm);
  for (let index = 1; index < sections.length; index += 2) {
    const block = sections[index + 1]!.split(/^failures:\s*$/m)[0]!.trim();
    blocks.set(sections[index]!, block);
  }
  return Object.entries(report.cases).map(([id, name]) =>
    statuses.get(id) === true ? { name, passed: true } : failedCase(name, blocks.get(id) ?? ''),
  );
}

export function parseCargoReport(report: CargoReport): CaseResult[] {
  const output = decodeCargoOutput(report.stdout);
  // 判题入口编译成功后，Cargo 仍可能在编译练习的二进制入口时失败。
  if (output.buildFailed) return loadFailure(report, output);

  const entries = output.messages.flatMap((message) => {
    const parsed = TestArtifact.safeParse(message);
    return parsed.success ? [parsed.data] : [];
  });
  const ownEntry = entries.find(
    ({ manifest_path, target }) =>
      resolve(manifest_path) === resolve(report.stage, 'Cargo.toml') &&
      resolve(target.src_path) === resolve(report.stage, 'tests', 'grade.rs') &&
      target.kind.includes('test'),
  );
  if (ownEntry === undefined) return loadFailure(report, output);
  if (ownEntry.fresh) throw new Error('Cargo 复用了旧判题程序，无法确认它来自这次复制的代码');
  if (entries.length !== 1) throw new Error('Cargo 编译了多个 grade 入口，无法确认判题结果');
  return readTestResults(report, output.testOutput);
}

export const cargoAdapter: ReporterAdapter = {
  read(reportPath) {
    return parseCargoReport(Report.parse(JSON.parse(readFileSync(reportPath, 'utf8'))));
  },
};
