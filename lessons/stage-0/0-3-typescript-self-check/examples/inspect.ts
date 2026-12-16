// 用本课程的 TypeScript 检查一个示例文件，按行号打印类型错误和标了「// 看类型」的那一行的类型。
// 在课程目录下运行：node examples/inspect.ts examples/types/<文件名>.ts
//
// 标记的用法：
//   const inBranch = event; // 看类型   → 打印 inBranch 的类型
//   type A = Extract<…>;     // 看类型   → 打印 A 展开后的类型

import { dirname, resolve } from 'node:path';
import ts from 'typescript';

const MARKER = '// 看类型';

const file = process.argv[2];
if (file === undefined) {
  console.error('用法：node examples/inspect.ts <示例文件>');
  process.exit(2);
}
const fileName = resolve(file);

// 编译选项取离示例文件最近的 tsconfig.json，与编辑器里看到的一致
const configPath = ts.findConfigFile(dirname(fileName), (path) => ts.sys.fileExists(path));
if (configPath === undefined) throw new Error(`找不到 ${fileName} 所在目录的 tsconfig.json`);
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

const program = ts.createProgram([fileName], parsed.options);
const checker = program.getTypeChecker();
const source = program.getSourceFile(fileName);
if (source === undefined) throw new Error(`找不到 ${fileName}`);

const lines = new Map<number, string[]>();
const add = (position: number, text: string) => {
  const line = source.getLineAndCharacterOfPosition(position).line + 1;
  lines.set(line, [...(lines.get(line) ?? []), text]);
};

// 类型错误：完整打印，细节（为什么不能赋值）缩进在下面
for (const diagnostic of [
  ...program.getSyntacticDiagnostics(source),
  ...program.getSemanticDiagnostics(source),
]) {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
  add(diagnostic.start ?? 0, `报错：${message.replace(/\n\s*/g, '\n          ')}`);
}

// 标了「看类型」的声明：打印它的类型，类型别名展开一层
const flags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.InTypeAlias;
function visit(node: ts.Node): void {
  const lineEnd = source!.text.indexOf('\n', node.getEnd());
  const rest = source!.text.slice(node.getEnd(), lineEnd === -1 ? undefined : lineEnd);
  if (rest.includes(MARKER)) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const type = checker.getTypeAtLocation(node.name);
      add(node.getStart(), `${node.name.text}: ${checker.typeToString(type, undefined, flags)}`);
    } else if (ts.isTypeAliasDeclaration(node)) {
      const type = checker.getTypeAtLocation(node.name);
      add(node.getStart(), `${node.name.text} = ${checker.typeToString(type, undefined, flags)}`);
    }
  }
  ts.forEachChild(node, visit);
}
visit(source);

if (lines.size === 0) console.log('没有类型错误，也没有标「看类型」的行');
for (const [line, texts] of [...lines].sort(([a], [b]) => a - b)) {
  for (const text of texts) console.log(`第 ${line} 行  ${text}`);
}
