// 判题用：把学习者文件里的 AgentEvent 联合多加一个成员，在内存里重新检查类型，
// 看「新事件没人处理」能不能在编译时被发现。不改动学习者的文件。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_COMPILER_OPTIONS } from '@mll/lesson-kit/types';
import ts from 'typescript';

/** 与 @mll/lesson-kit/types 的 checkTypes 用同一份编译选项 */
const OPTIONS: ts.CompilerOptions = { ...DEFAULT_COMPILER_OPTIONS };

export type AddMemberResult =
  | { kind: 'not-union' } // 找不到 type AgentEvent = … 的声明（比如写成了 interface）
  | { kind: 'checked'; errors: string[] }; // 加了成员之后文件里的类型错误

/** 在 typeName 的类型别名后面并上 member，返回加完之后学习者文件里的类型错误 */
export function errorsAfterAddingMember(
  learnerFile: string,
  typeName: string,
  member: string,
): AddMemberResult {
  const file = resolve(learnerFile);
  const original = readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, original, ts.ScriptTarget.ES2024, true);
  const alias = source.statements.find(
    (statement): statement is ts.TypeAliasDeclaration =>
      ts.isTypeAliasDeclaration(statement) && statement.name.text === typeName,
  );
  if (alias === undefined) return { kind: 'not-union' };

  const start = alias.type.getStart(source);
  const end = alias.type.getEnd();
  const changed = `${original.slice(0, start)}(${original.slice(start, end)}) | ${member}${original.slice(end)}`;

  const host = ts.createCompilerHost(OPTIONS, true);
  const getSourceFile = host.getSourceFile.bind(host);
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => (resolve(name) === file ? changed : readFile(name));
  host.getSourceFile = (name, version, onError, create) =>
    resolve(name) === file
      ? ts.createSourceFile(name, changed, version, true)
      : getSourceFile(name, version, onError, create);
  const program = ts.createProgram({ rootNames: [file], options: OPTIONS, host });
  const checked = program.getSourceFile(file)!;
  const errors = program.getSemanticDiagnostics(checked).map((diagnostic) => {
    const { line } = checked.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
    return `第 ${line + 1} 行：${text}`;
  });
  return { kind: 'checked', errors };
}
