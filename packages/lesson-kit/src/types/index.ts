import { existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';

/**
 * 判类型的帮手：用 TypeScript 的编译 API 在内存里检查学习者的文件和一组断言。
 * 一次判题只建一个 Program：每条断言是一个内存里的文件，用 `import … from 'learner'` 引用学习者的文件，
 * 按文件把诊断分给各条断言。
 */

/** 断言代码里用这个模块名引用学习者的文件 */
export const LEARNER_MODULE = 'learner';

interface AssertionBase {
  /** 要求描述，即判题输出里的用例名 */
  requirement: string;
  /** 断言代码，用 `import { … } from 'learner'` 引用学习者文件的导出 */
  code: string;
}

/** 应当能通过类型检查 */
export interface CompilesAssertion extends AssertionBase {
  expect: 'compiles';
}

/** 应当报类型错误，而且错误要出现在指定的那一行 */
export interface ErrorAssertion extends AssertionBase {
  expect: 'error';
  /** 错误应当出现在断言代码的第几行（从 1 开始），只认这一行的诊断；可以用 lineOf 算 */
  line: number;
  /** 可以再要求报错信息里包含这段文字 */
  errorIncludes?: string;
}

export type TypeAssertion = CompilesAssertion | ErrorAssertion;

/** 断言代码里第一处包含这段文字的行号（从 1 开始），给 ErrorAssertion 的 line 用 */
export function lineOf(code: string, text: string): number {
  const index = code.split('\n').findIndex((line) => line.includes(text));
  if (index === -1) throw new Error(`断言代码里没有「${text}」`);
  return index + 1;
}

export interface TypeDiagnostic {
  /** 相对 displayRoot 的路径，用 / 分隔 */
  file: string;
  /** 从 1 开始 */
  line: number;
  column: number;
  message: string;
}

export interface AssertionResult {
  requirement: string;
  passed: boolean;
  /** 没通过时的「说明 / 期望 / 实际」 */
  message?: string;
  expected?: string;
  actual?: string;
}

export interface TypeCheckOptions {
  /** 学习者的文件（绝对路径或相对 process.cwd()） */
  learnerFile: string;
  assertions: readonly TypeAssertion[];
  /** 覆盖默认的编译选项（默认与仓库的 tsconfig.base.json 一致：strict、nodenext） */
  compilerOptions?: ts.CompilerOptions;
  /** 诊断里的文件路径相对它显示，默认是学习者文件所在目录 */
  displayRoot?: string;
}

export interface TypeCheckReport {
  /** 学习者文件自身的类型错误，带文件和行号；有它时断言的结论可能不可信 */
  learnerErrors: TypeDiagnostic[];
  results: AssertionResult[];
}

/** checkTypes 默认的编译选项（与仓库的 tsconfig.base.json 一致）；判题里另行编译时引用它，免得两边不一致 */
export const DEFAULT_COMPILER_OPTIONS: Readonly<ts.CompilerOptions> = {
  target: ts.ScriptTarget.ES2024,
  lib: ['lib.es2024.d.ts'],
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  strict: true,
  noUncheckedIndexedAccess: true,
  noEmit: true,
  allowImportingTsExtensions: true,
  skipLibCheck: true,
  types: [],
};

export function checkTypes(options: TypeCheckOptions): TypeCheckReport {
  const learnerFile = resolve(options.learnerFile);
  if (!existsSync(learnerFile)) throw new Error(`找不到学习者的文件：${learnerFile}`);
  const displayRoot = options.displayRoot ?? dirname(learnerFile);
  // 断言文件放在学习者文件旁边（只存在于内存里），用 .mts 让它们按 ES 模块解析
  const assertionFiles = options.assertions.map((_, index) =>
    join(dirname(learnerFile), `__type_assertion_${index}.mts`),
  );
  const sources = new Map(
    assertionFiles.map((file, index) => [file, options.assertions[index]!.code]),
  );
  for (const assertion of options.assertions) assertNamedImports(assertion);

  const compilerOptions = { ...DEFAULT_COMPILER_OPTIONS, ...options.compilerOptions };
  const host = ts.createCompilerHost(compilerOptions, true);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.readFile = (file) => sources.get(resolve(file)) ?? readFile(file);
  host.fileExists = (file) => sources.has(resolve(file)) || fileExists(file);
  host.getSourceFile = (file, languageVersion, onError, shouldCreate) => {
    const text = sources.get(resolve(file));
    return text === undefined
      ? getSourceFile(file, languageVersion, onError, shouldCreate)
      : ts.createSourceFile(file, text, languageVersion, true);
  };
  // 'learner' 解析到学习者的文件，其余照常解析
  host.resolveModuleNameLiterals = (literals, containingFile, redirected, resolvedOptions) =>
    literals.map((literal) =>
      literal.text === LEARNER_MODULE
        ? {
            resolvedModule: {
              resolvedFileName: learnerFile,
              extension: extensionOf(learnerFile),
              isExternalLibraryImport: false,
            },
          }
        : ts.resolveModuleName(
            literal.text,
            containingFile,
            resolvedOptions,
            host,
            undefined,
            redirected,
          ),
    );

  const program = ts.createProgram({
    rootNames: [learnerFile, ...assertionFiles],
    options: compilerOptions,
    host,
  });
  const syntaxOf = (file: string): readonly ts.Diagnostic[] => {
    const source = program.getSourceFile(file);
    return source === undefined ? [] : program.getSyntacticDiagnostics(source);
  };
  const diagnosticsOf = (file: string): readonly ts.Diagnostic[] => {
    const source = program.getSourceFile(file);
    if (source === undefined) return [];
    return [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)];
  };

  const learnerErrors = diagnosticsOf(learnerFile).map((diagnostic) =>
    toDiagnostic(diagnostic, displayRoot),
  );
  const results = options.assertions.map((assertion, index) =>
    judgeAssertion(
      assertion,
      syntaxOf(assertionFiles[index]!),
      diagnosticsOf(assertionFiles[index]!),
    ),
  );
  return { learnerErrors, results };
}

// 从 'learner' 导入的名字不存在：学习者漏了导出（或名字写错），不是类型写得对不对的问题
const MISSING_EXPORT_CODES = new Set([2305, 2306, 2459, 2460, 2614, 2724]);
// 断言代码自己写错了：语法错误、找不到名字。这是判题测试的问题，直接抛错，不能当成「报错了」
const AUTHORING_CODES = new Set([2304, 2552]);

/**
 * 断言代码只能用具名导入引用学习者的文件：import { a, type B } from 'learner'。
 * 命名空间导入（import * as L）或默认导入时，学习者漏了导出报的是「属性不存在」「没有默认导出」这类普通类型错误，
 * 「应当报错」的断言会被误判为通过，所以直接抛错。
 */
function assertNamedImports(assertion: TypeAssertion): void {
  const source = ts.createSourceFile('assertion.mts', assertion.code, ts.ScriptTarget.ES2024);
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== LEARNER_MODULE
    ) {
      continue;
    }
    const clause = statement.importClause;
    const namespace =
      clause?.namedBindings !== undefined && ts.isNamespaceImport(clause.namedBindings);
    if (clause === undefined || clause.name !== undefined || namespace) {
      throw new Error(
        `类型断言「${assertion.requirement}」要用具名导入引用学习者的文件，如 import { isString } from '${LEARNER_MODULE}'；` +
          '命名空间导入、默认导入在学习者漏了导出时会被误判',
      );
    }
  }
}

function judgeAssertion(
  assertion: TypeAssertion,
  syntax: readonly ts.Diagnostic[],
  diagnostics: readonly ts.Diagnostic[],
): AssertionResult {
  const { requirement } = assertion;
  const authoring = [...syntax, ...diagnostics.filter((d) => AUTHORING_CODES.has(d.code))];
  if (authoring.length > 0) {
    throw new Error(`类型断言「${requirement}」的代码自身有错误：${describe(authoring[0]!)}`);
  }
  const missing = diagnostics.find((diagnostic) => MISSING_EXPORT_CODES.has(diagnostic.code));
  if (missing !== undefined) {
    const name = missingName(missing);
    return {
      requirement,
      passed: false,
      message: name === undefined ? '你的文件还没有导出要求的内容' : `你的文件没有导出 ${name}`,
      expected: name === undefined ? '按要求导出' : `导出 ${name}`,
      actual: name === undefined ? '没有导出' : `没有导出 ${name}`,
    };
  }
  const texts = diagnostics.map((diagnostic) => describe(diagnostic));
  if (assertion.expect === 'compiles') {
    if (texts.length === 0) return { requirement, passed: true };
    return {
      requirement,
      passed: false,
      message: '这段代码应当能通过类型检查',
      expected: '没有类型错误',
      actual: texts[0]!,
    };
  }
  // 只认指定那一行的诊断：别处报错不算「这个用法被拒绝了」
  const onLine = diagnostics.filter((diagnostic) => lineNumber(diagnostic) === assertion.line);
  if (onLine.length === 0) {
    return {
      requirement,
      passed: false,
      message: '这段代码应当报类型错误：类型写得太宽，错误的用法也被接受了',
      expected: '类型检查报错',
      // 断言代码的行号学习者看不到，只说明报错的不是要求的那一处
      actual:
        texts.length === 0 ? '没有报错，能通过类型检查' : `报错的不是要求的那一处：${texts[0]!}`,
    };
  }
  const wanted = assertion.errorIncludes;
  const lineTexts = onLine.map((diagnostic) => describe(diagnostic));
  if (wanted !== undefined && !lineTexts.some((text) => text.includes(wanted))) {
    return {
      requirement,
      passed: false,
      message: '这段代码报了类型错误，但不是要求的那种',
      expected: `报错信息包含「${wanted}」`,
      actual: lineTexts[0]!,
    };
  }
  return { requirement, passed: true };
}

function lineNumber(diagnostic: ts.Diagnostic): number | undefined {
  if (diagnostic.file === undefined || diagnostic.start === undefined) return undefined;
  return diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1;
}

function missingName(diagnostic: ts.Diagnostic): string | undefined {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
  return (/exported member(?: named)? '([^']+)'/.exec(message) ??
    /declares '([^']+)' locally/.exec(message))?.[1];
}

/** 诊断信息展开成一行，带断言代码里的行号 */
function describe(diagnostic: ts.Diagnostic): string {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
  if (diagnostic.file === undefined || diagnostic.start === undefined) return message;
  const { line } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
  return `第 ${line + 1} 行：${message}`;
}

function toDiagnostic(diagnostic: ts.Diagnostic, displayRoot: string): TypeDiagnostic {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
  if (diagnostic.file === undefined || diagnostic.start === undefined) {
    return { file: '', line: 0, column: 0, message };
  }
  const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
  return {
    file: relative(displayRoot, diagnostic.file.fileName).split('\\').join('/'),
    line: line + 1,
    column: character + 1,
    message,
  };
}

function extensionOf(file: string): ts.Extension {
  if (file.endsWith('.tsx')) return ts.Extension.Tsx;
  if (file.endsWith('.mts')) return ts.Extension.Mts;
  if (file.endsWith('.cts')) return ts.Extension.Cts;
  if (file.endsWith('.d.ts')) return ts.Extension.Dts;
  return ts.Extension.Ts;
}

/** 把没通过的断言写成「说明 / 期望 / 实际」三段，判题输出按这个格式拆开显示 */
export function formatFailure(result: AssertionResult): string {
  return [
    result.message ?? '',
    `期望：${result.expected ?? ''}`,
    `实际：${result.actual ?? ''}`,
  ].join('\n');
}

/** 在 Vitest 用例里用：断言没通过时抛出带三段说明的错误 */
export function assertTypeResult(result: AssertionResult): void {
  if (!result.passed) throw new Error(formatFailure(result));
}

/** 学习者文件自身有类型错误时抛错，带文件和行号；放在第一条用例里，先让学习者把文件改到能编译 */
export function assertNoLearnerErrors(report: TypeCheckReport): void {
  if (report.learnerErrors.length === 0) return;
  const [first] = report.learnerErrors;
  throw new Error(
    [
      `你的文件自身有 ${report.learnerErrors.length} 处类型错误，先改到能通过类型检查`,
      '期望：没有类型错误',
      `实际：${first!.file} 第 ${first!.line} 行：${first!.message}`,
    ].join('\n'),
  );
}
