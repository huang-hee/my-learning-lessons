import ts from 'typescript';
import type { FunctionBody } from './clike.ts';

const SCRIPT_KINDS: Record<string, ts.ScriptKind> = {
  '.ts': ts.ScriptKind.TS,
  '.tsx': ts.ScriptKind.TSX,
  '.js': ts.ScriptKind.JS,
  '.mjs': ts.ScriptKind.JS,
  '.jsx': ts.ScriptKind.JSX,
};

function nameOf(node: ts.Node): string {
  const named = node as { name?: ts.Node };
  if (named.name !== undefined) return named.name.getText();
  const { parent } = node;
  if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) {
    return parent.name.getText();
  }
  return '(匿名)';
}

/**
 * 找最外层的函数：声明、方法、箭头函数、函数表达式。构造函数不动：
 * 派生类必须先调用 super()，字段也在那里赋值，提前返回会变成另一种错误。
 * 只有一个表达式的箭头函数没有函数体可插，返回要替换的范围。
 */
export function findTypeScriptFunctions(
  source: string,
  extension: string,
): (FunctionBody & { replaceUntil?: number })[] {
  const file = ts.createSourceFile(
    `source${extension}`,
    source,
    ts.ScriptTarget.Latest,
    true,
    SCRIPT_KINDS[extension] ?? ts.ScriptKind.TS,
  );
  const found: (FunctionBody & { replaceUntil?: number })[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isConstructorDeclaration(node)) return;
    if (ts.isFunctionLike(node) && 'body' in node && node.body !== undefined) {
      const body = node.body as ts.Node;
      const base = { name: nameOf(node), text: node.getText() };
      if (ts.isBlock(body)) {
        found.push({ ...base, insertAt: body.getStart() + 1, stub: ' return undefined as never;' });
      } else {
        found.push({
          ...base,
          insertAt: body.getStart(),
          replaceUntil: body.getEnd(),
          stub: 'undefined as never',
        });
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (!extension.startsWith('.ts')) {
    for (const item of found) item.stub = item.stub.replace(' as never', '');
  }
  return found;
}
