import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { z } from 'zod';
import { displayPrefix } from '../judge-tools.ts';
import { describeCargoFailure } from '../cargo-build.ts';
import { describeCase } from './cargo-cases.ts';
import type { CaseResult, ReporterAdapter } from './types.ts';
import { splitUnsupported } from './unsupported.ts';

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
  stderr: z.string().default(''),
  /** 判题程序逐条运行的记录；没编译成功时没有 */
  run: z
    .object({
      listed: z.array(z.string()),
      cases: z.array(
        z.object({
          id: z.string(),
          status: z.enum(['ok', 'failed', 'ignored', 'stopped']),
          output: z.string(),
          reason: z.string().optional(),
          stopped: z.enum(['timeout', 'memory', 'output']).optional(),
          elapsedMs: z.number().optional(),
          code: z.number().nullable().optional(),
          signal: z.string().nullable().optional(),
        }),
      ),
    })
    .optional(),
  target: z.string(),
  stage: z.string(),
});

export type CargoReport = z.input<typeof Report>;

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
  /** 由宏展开得到时：展开的位置，以及宏定义在哪里 */
  expansion: z.unknown().optional(),
});

const Expansion = z.object({ span: Span, def_site_span: Span.nullish() });

/** 宏定义的位置，由外到内 */
function definitions(span: z.infer<typeof Span>): z.infer<typeof Span>[] {
  const expansion = Expansion.safeParse(span.expansion);
  if (!expansion.success) return [];
  const { def_site_span: site, span: outer } = expansion.data;
  return [...(site ? [{ ...site, is_primary: true }] : []), ...definitions(outer)];
}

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
  raw: string;
}

export function decodeCargoOutput(stdout: string): CargoOutput {
  const messages: unknown[] = [];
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
    rawLines.push(line);
  }
  return { messages, buildFailed, raw: rawLines.join('\n') };
}

/** 除了第一处，还有几处错误只列位置时最多列几条 */
const MAX_LISTED = 5;
/** 一处诊断最多显示的行数 */
const MAX_LINES = 40;

/**
 * 编译器排好版的诊断：源码、主次标注、help、note 都在。读借用检查的错误要靠次标注指出的另一处，不能只留主标注。
 * 文件换成练习目录里的，从仓库根目录能打开。太长时从后往前收起附注，第一段（源码和标注）始终完整。
 */
function showDiagnostic(
  { rendered, code, message }: z.infer<typeof Diagnostic>['message'],
  label: string | null,
  display: (path: string) => string,
): string {
  if (rendered === null) {
    return [[code?.code, message].filter(Boolean).join(' '), label].filter(Boolean).join('\n');
  }
  const text = rendered
    .trimEnd()
    .replace(
      /^( *(?:-->|:::) )((?!tests[\\/])[^\s/\\:][^:]*\.rs:)/gm,
      (_, arrow: string, file: string) => `${arrow}${display(file.replaceAll('\\', '/'))}`,
    );
  // help: 和 note: 顶格开始新的一段，「= note:」接在源码下面
  const sections = text.split(/\n(?=(?:help|note|warning): | *= (?:help|note): )/);
  const kept: string[] = [];
  let count = 0;
  for (const section of sections) {
    count += section.split('\n').length;
    if (kept.length > 0 && count > MAX_LINES) break;
    kept.push(section);
  }
  const hidden = sections.slice(kept.length).join('\n').split('\n').length;
  if (kept.length < sections.length) kept.push(`……还有 ${hidden} 行附注，加 --verbose 可以看到`);
  return kept.join('\n');
}

const COMPILE = {
  message: '练习代码没有通过编译。先打开下面的文件，按编译器标出的原因修改。',
  expected: '练习代码能够编译，Cargo 可以开始运行判题测试',
};
const INTERFACE = {
  message:
    '你的代码自己能编译，但判题照要求来用时编译不过：公开的名字、参数、返回类型或约束和要求的不一样。',
  expected: '公开的接口和课文「要求」里写的一致',
};

function unverified(report: CargoReport): CaseResult[] {
  return Object.values(report.cases).map((name) => ({ name, passed: false, skipped: true }));
}

/** 编译没有成功，又没有练习代码里的位置可以指 */
function withoutPlace(
  report: CargoReport,
  output: CargoOutput,
  diagnostics: z.infer<typeof Diagnostic>['message'][],
  inTests: { file: string; span: z.infer<typeof Span> } | undefined,
  display: (path: string) => string,
): CaseResult[] {
  const name = '判题测试没能运行（Cargo 编译）';
  const [first] = diagnostics;
  const stack = diagnostics
    .map(({ rendered, message }) => rendered ?? message)
    .join('\n')
    .trim();
  if (inTests !== undefined && first !== undefined) {
    const { file, span } = inTests;
    return [
      {
        name,
        passed: false,
        loadFailed: true,
        ...INTERFACE,
        actual: [
          `编译器报在判题代码的 ${file.split(sep).join('/')}:${span.line_start}:${span.column_start}。不用改它，看它是怎样用你的代码的`,
          '',
          showDiagnostic(first, span.label, display),
        ].join('\n'),
        stack,
      },
      ...unverified(report),
    ];
  }
  const practice = displayPrefix(report.target).replace(/\/$/, '') || '练习目录';
  const cargo =
    first === undefined
      ? describeCargoFailure(
          report.stderr ?? '',
          (text) => text.replaceAll(report.stage, practice),
          practice,
        )
      : { ...COMPILE, actual: showDiagnostic(first, null, display), stack };
  if (cargo !== undefined) {
    return [{ name, passed: false, loadFailed: true, ...cargo }, ...unverified(report)];
  }
  if (output.buildFailed) throw new Error('Cargo 编译失败，编译器没有标出练习或判题文件中的位置');
  throw new Error('Cargo 未编译出 tests/grade.rs 的原生测试入口');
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
  // 判题用到练习公开的东西时才报错的，主位置在判题代码里，练习里的位置在附注或宏的定义处
  const own =
    errors.find(isExercise) ??
    diagnostics
      .flatMap((diagnostic) =>
        localSpans(diagnostic, [
          ...diagnostic.spans.flatMap(definitions),
          ...(diagnostic.children ?? [])
            .filter(({ level }) => level === 'note')
            .flatMap(({ spans }) => spans),
        ]),
      )
      .find(isExercise);
  const display = (path: string) => `${displayPrefix(report.target)}${path.split(sep).join('/')}`;
  if (own === undefined) return withoutPlace(report, output, diagnostics, errors[0], display);
  const { file, span, diagnostic } = own;
  const describe = (item: (typeof errors)[number]) =>
    [
      `${display(item.file)}:${item.span.line_start}:${item.span.column_start}`,
      item.diagnostic.code?.code,
      item.diagnostic.message.split('\n', 1)[0],
    ]
      .filter(Boolean)
      .join(' ');
  const usedByTests = errors.every((item) => !isExercise(item));
  const showsTests = /(?:-->|:::) tests[\\/]/.test(diagnostic.rendered ?? '');
  const others = errors.filter((item) => item.diagnostic !== diagnostic && isExercise(item));
  const listed = [...new Set(others.map(describe))];
  return [
    {
      name: '判题测试没能运行（Cargo 编译）',
      passed: false,
      loadFailed: true,
      ...(usedByTests ? INTERFACE : COMPILE),
      actual: [
        `${display(file)}:${span.line_start}:${span.column_start}`,
        ...(usedByTests || showsTests
          ? ['下面写着 tests/ 的位置在判题代码里，不用改它，要改的是上面这一行']
          : []),
        '',
        showDiagnostic(diagnostic, span.label, (path) => display(path)),
        ...(listed.length === 0
          ? []
          : [
              '',
              `另外 ${listed.length} 处错误，改完上面的再看：`,
              ...listed.slice(0, MAX_LISTED),
              ...(listed.length > MAX_LISTED ? ['……'] : []),
            ]),
      ].join('\n'),
      stack: diagnostics
        .map(({ rendered, message }) => rendered ?? message)
        .join('\n')
        .trim(),
    },
    ...unverified(report),
  ];
}

function readTestResults(report: CargoReport): CaseResult[] {
  const ids = Object.keys(report.cases);
  const { run } = report;
  if (run === undefined) throw new Error(`Cargo 没有运行 cases.json 中列出的 ${ids.length} 条要求`);
  const listed = new Set(run.listed);
  const unknown = run.listed.find((id) => !Object.hasOwn(report.cases, id));
  const missing = ids.find((id) => !listed.has(id));
  if (unknown !== undefined || missing !== undefined || listed.size !== run.listed.length) {
    throw new Error(
      `判题测试与 cases.json 不一致（${unknown === undefined ? `缺少用例 ${missing ?? ''}` : `多出用例 ${unknown}`}）`,
    );
  }
  const cases = new Map(run.cases.map((item) => [item.id, item]));
  const paths = { stage: report.stage, prefix: displayPrefix(report.target) };
  return Object.entries(report.cases).map(([id, name]) => {
    const item = cases.get(id);
    if (item?.status === 'ok') return { name, passed: true };
    if (item?.status === 'ignored') {
      const unsupported = splitUnsupported(item.reason);
      if (unsupported !== undefined) return { name, passed: true, unsupported };
      throw new Error(`cases.json 里的 ${id} 被标成了 #[ignore]`);
    }
    if (item !== undefined) return describeCase(name, item, paths);
    return {
      name,
      passed: false,
      skipped: true,
      message: '没有轮到这一条：前面的要求用完了判题的时间。先解决它们，再判一次',
    };
  });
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
  return readTestResults(report);
}

export const cargoAdapter: ReporterAdapter = {
  read(reportPath) {
    return parseCargoReport(Report.parse(JSON.parse(readFileSync(reportPath, 'utf8'))));
  },
};
