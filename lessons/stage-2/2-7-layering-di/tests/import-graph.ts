// 静态检查导入关系：从一个文件出发，沿着它导入的本地文件一路往下找，看有没有碰到不该依赖的模块。
// 只读源码、不运行；相对路径带不带扩展名、.js 写法、type 导入、export … from、import()、require 都算导入。
// 只含类型的导入（import type、export type … from、类型里的 import('…')）运行时会被删掉，
// 规则可以用 allowTypeOnly 放行它们。
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export interface ForbiddenRule {
  /** 包名（node: 前缀去掉后比较） */
  packages: RegExp;
  /** 相对 src 的本地路径，用 / 分隔 */
  local?: RegExp;
  label: string;
  /** 只含类型的导入不算违规：编译后整句被删掉，运行时不依赖它 */
  allowTypeOnly?: boolean;
}

export interface Violation {
  /** 从入口到违规导入的路径，如 session-service.ts → helpers.ts → fastify */
  chain: string[];
  reason: string;
}

/** 能绕过静态检查的写法：动态拿到模块，就看不出导入了什么 */
const DYNAMIC_LOADERS = new Set(['getBuiltinModule', 'createRequire', 'eval']);

interface Found {
  specifier: string | null;
  how: string;
  typeOnly: boolean;
}

function collect(file: string): Found[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const found: Found[] = [];
  const literal = (node: ts.Node | undefined): string | null =>
    node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      ? node.text
      : null;

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      // import { type A } from 只删掉 A，整句还在运行时导入；import type 才整句删掉
      const typeOnly = node.importClause?.isTypeOnly === true;
      found.push({ specifier: literal(node.moduleSpecifier), how: '导入', typeOnly });
    } else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier !== undefined) {
        const typeOnly = node.isTypeOnly;
        found.push({ specifier: literal(node.moduleSpecifier), how: '导入', typeOnly });
      }
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      const specifier = literal(node.moduleReference.expression);
      found.push({ specifier, how: 'import = require', typeOnly: node.isTypeOnly });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      const specifier = literal(node.argument.literal);
      found.push({ specifier, how: "类型里的 import('…')", typeOnly: true });
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword) {
        found.push({ specifier: literal(node.arguments[0]), how: 'import()', typeOnly: false });
      } else if (ts.isIdentifier(callee) && callee.text === 'require') {
        found.push({ specifier: literal(node.arguments[0]), how: 'require()', typeOnly: false });
      }
    } else if (ts.isIdentifier(node) && DYNAMIC_LOADERS.has(node.text)) {
      found.push({ specifier: null, how: node.text, typeOnly: false });
    } else if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'Function'
    ) {
      found.push({ specifier: null, how: 'new Function', typeOnly: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

/** 按 Node 加 TypeScript 的习惯找本地文件：原样、.js 换 .ts、补扩展名、目录下的 index */
function resolveLocal(from: string, specifier: string): string | null {
  const bare = specifier.split(/[?#]/)[0]!;
  const base = bare.startsWith('file:') ? fileURLToPath(bare) : resolve(dirname(from), bare);
  const candidates = [
    base,
    base.replace(/\.js$/, '.ts'),
    base.replace(/\.mjs$/, '.mts'),
    base.replace(/\.jsx$/, '.tsx'),
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mts`,
    resolve(base, 'index.ts'),
  ];
  const hit = candidates.find(isFile);
  return hit === undefined ? null : realpathSync.native(hit);
}

function isLocal(specifier: string): boolean {
  return specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('file:');
}

export function findViolations(
  entry: string,
  srcRoot: string,
  rules: readonly ForbiddenRule[],
): Violation[] {
  const root = realpathSync.native(srcRoot);
  const show = (file: string): string => relative(root, file).split(sep).join('/');
  const violations: Violation[] = [];
  // 同一个文件可能先经类型导入、再经普通导入碰到，两种各查一遍
  const seen = new Set<string>();
  const queue: { file: string; chain: string[]; typeOnly: boolean }[] = [];
  const start = realpathSync.native(entry);
  queue.push({ file: start, chain: [show(start)], typeOnly: false });
  seen.add(`${start}|false`);

  while (queue.length > 0) {
    const { file, chain, typeOnly: reachedByType } = queue.shift()!;
    for (const { specifier, how, typeOnly: typeImport } of collect(file)) {
      // 经过只含类型的导入走到这里的，运行时整条链都不存在
      const typeOnly = reachedByType || typeImport;
      const active = rules.filter((item) => !(typeOnly && item.allowTypeOnly === true));
      if (specifier === null) {
        violations.push({
          chain,
          reason: `用了 ${how}：动态拿到的模块看不出是什么，服务层不需要这样写`,
        });
        continue;
      }
      if (isLocal(specifier)) {
        const resolved = resolveLocal(file, specifier);
        if (resolved === null) {
          violations.push({ chain: [...chain, specifier], reason: '找不到导入的文件' });
          continue;
        }
        const path = show(resolved);
        // 大小写不敏感的文件系统上 ./HTTP/x.ts 也能导入，比较时统一小写
        const rule = active.find((item) => item.local?.test(path.toLowerCase()));
        if (rule !== undefined) {
          violations.push({ chain: [...chain, path], reason: `依赖了${rule.label}` });
          continue;
        }
        const key = `${resolved}|${String(typeOnly)}`;
        if (!seen.has(key)) {
          seen.add(key);
          queue.push({ file: resolved, chain: [...chain, path], typeOnly });
        }
        continue;
      }
      const name = specifier.replace(/^node:/, '');
      const rule = active.find((item) => item.packages.test(name));
      if (rule !== undefined) {
        violations.push({ chain: [...chain, specifier], reason: `依赖了${rule.label}` });
      } else if (specifier.startsWith('#')) {
        violations.push({
          chain: [...chain, specifier],
          reason: '用了 package.json 的 imports 别名，判题看不出它指向哪里，改成相对路径',
        });
      }
    }
  }
  return violations;
}
