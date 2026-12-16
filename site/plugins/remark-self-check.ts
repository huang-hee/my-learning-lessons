// 构建时检查自测组：Quiz 的补课编号必须在课程总表里，Quiz 要直接放在 SelfCheck 里。
// 编号写错在构建阶段就报出文件位置，不会带着错编号上线。
import type { Curriculum } from '@mll/curriculum';
import type { Root } from 'mdast';
import { unknownRemedial } from '../theme/components/lesson/self-check-logic.ts';

export interface RemarkSelfCheckOptions {
  curriculum: Curriculum;
}

/** 只用到的 MDX JSX 节点字段 */
interface JsxNode {
  type: string;
  name?: string | null;
  attributes?: JsxAttribute[];
  children?: unknown[];
  position?: { start?: { line?: number } };
}

interface JsxAttribute {
  type: string;
  name?: string;
  value?: string | { type: string; value: string; data?: { estree?: unknown } } | null;
}

function isJsx(node: unknown): node is JsxNode {
  if (typeof node !== 'object' || node === null) return false;
  const { type } = node as { type?: unknown };
  return type === 'mdxJsxFlowElement' || type === 'mdxJsxTextElement';
}

function childrenOf(node: unknown): unknown[] {
  const { children } = node as { children?: unknown };
  return Array.isArray(children) ? children : [];
}

/** 从表达式的语法树里取出字符串字面量或字符串数组；不是字面量时返回 null */
function literalStrings(estree: unknown): string[] | null {
  const body = (estree as { body?: unknown[] } | undefined)?.body;
  const statement = body?.[0] as { expression?: unknown } | undefined;
  const expression = statement?.expression as
    { type?: string; value?: unknown; elements?: unknown[] } | undefined;
  const asString = (node: unknown) => {
    const literal = node as { type?: string; value?: unknown } | null;
    return literal?.type === 'Literal' && typeof literal.value === 'string' ? literal.value : null;
  };
  if (expression?.type === 'Literal') {
    const value = asString(expression);
    return value === null ? null : [value];
  }
  if (expression?.type === 'ArrayExpression') {
    const values = (expression.elements ?? []).map(asString);
    return values.every((value): value is string => value !== null) ? values : null;
  }
  return null;
}

/** 读 remedial 属性；写成变量或表达式（构建时算不出来）时返回 null */
export function remedialOf(node: JsxNode): string[] | null | undefined {
  const attribute = node.attributes?.find(
    (item) => item.type === 'mdxJsxAttribute' && item.name === 'remedial',
  );
  if (!attribute) return undefined;
  const { value } = attribute;
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return literalStrings(value.data?.estree);
  return null;
}

function where(file: { path?: string }, node: JsxNode): string {
  const line = node.position?.start?.line;
  return `${file.path ?? '课文'}${line ? `:${line}` : ''}`;
}

/** 找出 SelfCheck 里不是直接子元素的 Quiz（组件只认直接子元素） */
function nestedQuizzes(node: unknown, depth: number, found: JsxNode[]): JsxNode[] {
  for (const child of childrenOf(node)) {
    if (isJsx(child) && child.name === 'Quiz' && depth > 0) found.push(child);
    nestedQuizzes(child, depth + 1, found);
  }
  return found;
}

export function remarkSelfCheck({ curriculum }: RemarkSelfCheckOptions) {
  return (tree: Root, file: { path?: string }) => {
    const problems: string[] = [];
    const walk = (node: unknown) => {
      if (isJsx(node) && node.name === 'Quiz') {
        const ids = remedialOf(node);
        if (ids === null) {
          problems.push(
            `${where(file, node)}：remedial 只能写字符串或字符串数组，如 "R.1" 或 {['R.1', 'R.2']}`,
          );
        } else if (ids) {
          const missing = unknownRemedial(ids, curriculum);
          if (missing.length > 0) {
            problems.push(`${where(file, node)}：补课编号 ${missing.join('、')} 不在课程总表里`);
          }
        }
      }
      if (isJsx(node) && node.name === 'SelfCheck') {
        // 每道 Quiz 单独占行才是 SelfCheck 的直接子元素；写在同一行会被 MDX 包进段落，组件识别不到
        const direct = childrenOf(node).filter(isJsx);
        if (!direct.some((child) => child.name === 'Quiz')) {
          problems.push(`${where(file, node)}：SelfCheck 里至少要放一道 Quiz`);
        }
        const nested = nestedQuizzes(node, 0, []).filter((quiz) => !direct.includes(quiz));
        for (const quiz of nested) {
          problems.push(
            `${where(file, quiz)}：Quiz 要直接放在 SelfCheck 里、每道单独占行，不能套在其他元素里`,
          );
        }
      }
      for (const child of childrenOf(node)) walk(child);
    };
    walk(tree);
    if (problems.length > 0) {
      throw new Error(`自测组检查未通过：\n${problems.join('\n')}`);
    }
  };
}
