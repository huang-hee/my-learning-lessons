// 核对自测题：用本课程的 TypeScript 编译 quiz/ 下每道题的代码，确认课文里的答案与编译结果一致。
// 在课程目录下运行：node examples/check-quiz.ts（pnpm test 也会运行它）
//
// 每个选项写成一组「事实」：哪些位置必须报错、哪些位置不能报错、某个类型展开后是什么、运行时抛出什么。
// 正确选项的事实必须全部成立，错误选项至少有一条不成立。位置可以写行尾的标记（①②…）或声明的名字。

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import ts from 'typescript';

interface Facts {
  /** 必须报错的位置；写成 [位置, 报错里要有的文字] 时还要求报错内容 */
  fail?: (string | [string, string])[];
  /** 不能报错的位置 */
  ok?: string[];
  /** 类型别名或变量展开后的类型 */
  types?: Record<string, string>;
  /** 直接运行这个文件时，输出里要有的文字（如 TypeError） */
  throws?: string;
}

interface Question {
  file: string;
  options: Facts[];
  /** 从 1 开始，与课文 Quiz 的 answer 一致 */
  answer: number | number[];
}

const QUESTIONS: Question[] = [
  {
    file: 'q01.ts',
    answer: 2,
    options: [
      { fail: ['②'] },
      { fail: ['①'], ok: ['②'] },
      { fail: ['①', '②'] },
      { ok: ['①', '②'] },
    ],
  },
  {
    file: 'q02.ts',
    answer: 4,
    options: [
      { ok: ['①'] },
      { fail: [['①', "Property 'code' does not exist"]] },
      { fail: [['①', "right-hand side of an 'in' expression"]] },
      { fail: [['①', "'error' is possibly 'null'"]] },
    ],
  },
  {
    file: 'q03.ts',
    answer: [2, 3],
    options: [
      { fail: ['label'] },
      { fail: ['labelWithReturnType'] },
      { fail: ['labelChecked'] },
      { ok: ['label', 'labelWithReturnType', 'labelChecked'] },
    ],
  },
  {
    file: 'q04.ts',
    answer: 3,
    options: [
      { ok: ['①', '②'] },
      { fail: ['①'], ok: ['②'] },
      { fail: ['②'], ok: ['①'] },
      { fail: ['①', '②'] },
    ],
  },
  {
    file: 'q05.ts',
    answer: 2,
    options: [
      { fail: ['①'], ok: ['②', '③'] },
      { fail: ['①', '③'], ok: ['②'] },
      { fail: ['③'], ok: ['①', '②'] },
      { ok: ['①', '②', '③'] },
    ],
  },
  {
    file: 'q06.ts',
    answer: 4,
    options: [
      { types: { value: 'string' } },
      { types: { value: 'number' } },
      { types: { value: '"name" | "attempts"' } },
      { types: { value: 'string | number' } },
    ],
  },
  {
    file: 'q07.ts',
    answer: 1,
    // 四个选项都是在解释同一个报错：核对报错本身说的就是「T 可能是约束的另一个子类型」
    options: [
      { fail: [['①', 'could be instantiated with a different subtype']] },
      { fail: [['①', 'as const']] },
      { fail: [['①', 'parameter']] },
      { fail: [['①', 'default']] },
    ],
  },
  {
    file: 'q08.ts',
    answer: 3,
    options: [
      { fail: ['upper'] },
      { ok: ['upper'], throws: 'ToolCall' },
      { ok: ['upper'], throws: 'TypeError' },
      { ok: ['upper'], throws: '' },
    ],
  },
  {
    file: 'q09.ts',
    answer: 4,
    options: [
      { types: { A: '(string | number)[]', B: '(string | number)[]' } },
      { types: { A: '(string | number)[]', B: 'string[] | number[]' } },
      { types: { A: 'string[] | number[]', B: 'string[] | number[]' } },
      { types: { A: 'string[] | number[]', B: '(string | number)[]' } },
    ],
  },
  {
    file: 'q10.ts',
    answer: 1,
    options: [
      { types: { A: '{ value: number; }', B: 'never' } },
      { types: { A: 'Promise<{ value: number; }>', B: '{ id: string; }' } },
      { types: { A: '{ value: number; }', B: '{ id: string; }' } },
      { types: { A: 'never', B: 'never' } },
    ],
  },
  {
    file: 'q11.ts',
    answer: 3,
    options: [
      { types: { A: 'false', B: 'false' } },
      { types: { A: 'boolean', B: 'false' } },
      { types: { A: 'boolean', B: 'never' } },
      { types: { A: 'false', B: 'never' } },
    ],
  },
  {
    file: 'q12.ts',
    answer: 2,
    options: [
      { ok: ['①', '②'] },
      { fail: ['①'], ok: ['②'] },
      { fail: ['②'], ok: ['①'] },
      { fail: ['①', '②'] },
    ],
  },
  {
    file: 'q13.ts',
    answer: 1,
    options: [
      { types: { A: '["run", "step.started"]' } },
      { types: { A: '["run.step", "started"]' } },
      { types: { A: '["run", "step", "started"]' } },
      { types: { A: 'never' } },
    ],
  },
  {
    file: 'q14.ts',
    answer: [1, 2],
    options: [
      {
        ok: ['②'],
        types: { R1: '{ setStatus: (value: string) => void; setSteps: (value: number) => void; }' },
      },
      {
        ok: ['③'],
        types: { R2: '{ setStatus: (value: string) => void; setSteps: (value: number) => void; }' },
      },
      { ok: ['④'] },
      { ok: ['⑤'] },
    ],
  },
  {
    file: 'q15.ts',
    answer: 2,
    options: [
      { fail: ['②'], ok: ['①', '③', '④'] },
      { fail: ['②', '③'], ok: ['①', '④'] },
      { fail: ['①', '②'], ok: ['③', '④'] },
      { ok: ['①', '②', '③', '④'] },
    ],
  },
];

const QUIZ_DIR = join(import.meta.dirname, 'quiz');
const MARKER = /\/\/ ([①-⑳])\s*$/;

const configPath = join(QUIZ_DIR, 'tsconfig.json');
const parsed = ts.getParsedCommandLineOfConfigFile(
  configPath,
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    },
  },
);
if (parsed === undefined) throw new Error(`读不了 ${configPath}`);
const files = QUESTIONS.map((question) => join(QUIZ_DIR, question.file));
const program = ts.createProgram(files, parsed.options);
const checker = program.getTypeChecker();

/** 一道题代码的编译结果：每处报错的位置和内容，以及各个声明的范围和类型 */
function compile(file: string) {
  const source = program.getSourceFile(file);
  if (source === undefined) throw new Error(`找不到 ${file}`);
  const errors = program.getSemanticDiagnostics(source).map((diagnostic) => ({
    line: source.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line,
    position: diagnostic.start ?? 0,
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
  }));
  const markers = new Map<string, number>();
  source.text.split('\n').forEach((text, line) => {
    const mark = MARKER.exec(text)?.[1];
    if (mark) markers.set(mark, line);
  });
  const declarations = new Map<string, ts.Node>();
  const visit = (node: ts.Node): void => {
    if (
      (ts.isFunctionDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isVariableDeclaration(node)) &&
      node.name &&
      ts.isIdentifier(node.name)
    ) {
      declarations.set(node.name.text, node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  const errorsAt = (where: string) => {
    const line = markers.get(where);
    if (line !== undefined) return errors.filter((error) => error.line === line);
    const node = declarations.get(where);
    if (node === undefined) throw new Error(`${file}：找不到位置「${where}」`);
    const target = ts.isVariableDeclaration(node) ? node.parent.parent : node;
    return errors.filter(
      (error) => error.position >= target.getStart() && error.position < target.getEnd(),
    );
  };
  const typeOf = (name: string) => {
    const node = declarations.get(name);
    if (node === undefined || !('name' in node)) throw new Error(`${file}：找不到声明「${name}」`);
    const type = checker.getTypeAtLocation(node.name as ts.Node);
    // 类型别名展开一层，显示它算出来的结果，而不是别名自己的名字
    const flags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.InTypeAlias;
    return checker.typeToString(type, undefined, flags);
  };
  // 报错只能出现在标了记号或点了名的地方，别处有错说明题目代码本身写坏了
  const covered = (error: { line: number; position: number }) =>
    [...markers.values()].includes(error.line) ||
    [...declarations.keys()].some((name) => errorsAt(name).includes(error as never));
  return { errors, errorsAt, typeOf, covered };
}

/** 直接运行题目代码，取输出（只给需要的题用） */
function run(file: string): string {
  const result = spawnSync(process.execPath, [file], { encoding: 'utf8' });
  return `${result.stdout}${result.stderr}`;
}

/** 一组事实是否成立；不成立时给出第一条不成立的原因 */
function holds(file: string, facts: Facts, compiled: ReturnType<typeof compile>): string | null {
  for (const item of facts.fail ?? []) {
    const [where, text] = typeof item === 'string' ? [item, undefined] : item;
    const found = compiled.errorsAt(where);
    if (found.length === 0) return `${where} 没有报错`;
    if (text !== undefined && !found.some((error) => error.message.includes(text))) {
      return `${where} 的报错里没有「${text}」`;
    }
  }
  for (const where of facts.ok ?? []) {
    const found = compiled.errorsAt(where);
    if (found.length > 0) return `${where} 报错：${found[0]!.message.split('\n')[0]}`;
  }
  for (const [name, expected] of Object.entries(facts.types ?? {})) {
    const actual = compiled.typeOf(name);
    if (actual !== expected) return `${name} 是 ${actual}，不是 ${expected}`;
  }
  if (facts.throws !== undefined) {
    const output = run(file);
    const threw = /Error/.test(output);
    if (facts.throws === '' ? threw : !output.includes(facts.throws)) {
      return facts.throws === '' ? '运行时抛出了异常' : `运行输出里没有「${facts.throws}」`;
    }
  }
  return null;
}

let failed = 0;
QUESTIONS.forEach((question, index) => {
  const file = join(QUIZ_DIR, question.file);
  const compiled = compile(file);
  const answers = Array.isArray(question.answer) ? question.answer : [question.answer];
  const problems: string[] = [];
  const stray = compiled.errors.filter((error) => !compiled.covered(error));
  for (const error of stray) {
    problems.push(`第 ${error.line + 1} 行有没标记的报错：${error.message.split('\n')[0]}`);
  }
  question.options.forEach((facts, at) => {
    const reason = holds(file, facts, compiled);
    const correct = answers.includes(at + 1);
    if (correct && reason !== null) problems.push(`选项 ${at + 1} 是答案，但不成立：${reason}`);
    if (!correct && reason === null) problems.push(`选项 ${at + 1} 不是答案，但也成立`);
  });
  const label = `第 ${index + 1} 题（${question.file}）`;
  if (problems.length === 0) {
    console.log(`✓ ${label}：答案 ${answers.join('、')} 与编译结果一致`);
  } else {
    failed += 1;
    console.log(`✗ ${label}`);
    for (const problem of problems) console.log(`    ${problem}`);
  }
});

if (failed > 0) {
  console.log(`\n${failed} 道题的答案与编译结果不一致`);
  process.exit(1);
}
console.log(`\n${QUESTIONS.length} 道题的答案都与编译结果一致`);
