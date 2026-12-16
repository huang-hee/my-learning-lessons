// 示例脚本用：在内存里写一段引用被测文件的代码，问编译器其中几个变量是什么类型。
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';

const OPTIONS: ts.CompilerOptions = {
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

/**
 * code 里用 `from 'learner'` 引用被测文件；返回每个 `const 名字 = …` 的类型，
 * 以及这段代码里的类型错误（被测文件写得不对时，类型可能显示成 any 或报错）。
 */
export function previewTypes(
  learnerFile: string,
  code: string,
): { types: Map<string, string>; errors: string[] } {
  const target = resolve(learnerFile);
  const probe = join(dirname(target), '__preview__.mts');
  const text = code.replaceAll("'learner'", `'./${target.split(/[\\/]/).at(-1)}'`);
  const host = ts.createCompilerHost(OPTIONS, true);
  const getSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (file) => resolve(file) === probe || fileExists(file);
  host.getSourceFile = (file, version, onError, create) =>
    resolve(file) === probe
      ? ts.createSourceFile(file, text, version, true)
      : getSourceFile(file, version, onError, create);

  const program = ts.createProgram({ rootNames: [probe], options: OPTIONS, host });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(probe)!;
  const types = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const type = checker.getTypeAtLocation(node.name);
      // 联合类型逐个成员写出来，不显示成别名
      const parts = type.isUnion() ? type.types : [type];
      const show = (part: ts.Type) =>
        checker.typeToString(part, undefined, ts.TypeFormatFlags.NoTruncation);
      types.set(node.name.text, parts.map(show).join(' | '));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const errors = program
    .getSemanticDiagnostics(source)
    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '));
  return { types, errors };
}
