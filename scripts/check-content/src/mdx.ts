// 课文 MDX 的解析：与站点的 remark-self-check 一样读语法树，不用正则切源码
import type { Root } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { mdxFromMarkdown } from 'mdast-util-mdx';
import { mdxjs } from 'micromark-extension-mdxjs';

/** 只用到的 MDX JSX 节点字段 */
export interface JsxNode {
  type: string;
  name?: string | null;
  attributes?: { type: string; name?: string; value?: unknown }[];
  children?: unknown[];
  position?: { start?: { line?: number } };
}

export function isJsx(node: unknown): node is JsxNode {
  const type = (node as { type?: unknown } | null)?.type;
  return type === 'mdxJsxFlowElement' || type === 'mdxJsxTextElement';
}

export function childrenOf(node: unknown): unknown[] {
  const children = (node as { children?: unknown } | null)?.children;
  return Array.isArray(children) ? children : [];
}

export type Literal = string | number | Literal[];

/** 字面量表达式求值：字符串、数字、没有插值的模板字符串、由它们组成的数组；其他返回 undefined */
function evaluate(node: unknown): Literal | undefined {
  const expression = node as {
    type?: string;
    value?: unknown;
    elements?: unknown[];
    expressions?: unknown[];
    quasis?: { value?: { cooked?: string } }[];
  } | null;
  switch (expression?.type) {
    case 'Literal':
      return typeof expression.value === 'string' || typeof expression.value === 'number'
        ? expression.value
        : undefined;
    case 'TemplateLiteral':
      return expression.expressions?.length === 0
        ? (expression.quasis?.[0]?.value?.cooked ?? undefined)
        : undefined;
    case 'ArrayExpression': {
      const values = (expression.elements ?? []).map(evaluate);
      return values.every((value): value is Literal => value !== undefined) ? values : undefined;
    }
    default:
      return undefined;
  }
}

/** 读属性：没写返回 null；字符串属性直接取；{…} 表达式按字面量求值，算不出来返回 undefined */
export function attributeValue(node: JsxNode, name: string): Literal | null | undefined {
  const attribute = node.attributes?.find(
    (item) => item.type === 'mdxJsxAttribute' && item.name === name,
  );
  if (!attribute) return null;
  const { value } = attribute;
  if (typeof value === 'string') return value;
  const estree = (value as { data?: { estree?: { body?: { expression?: unknown }[] } } } | null)
    ?.data?.estree;
  return evaluate(estree?.body?.[0]?.expression);
}

/** frontmatter 不是 MDX：换成同样行数的空行，保证行号不变 */
function blankFrontmatter(source: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/.exec(source);
  return match ? match[0].replace(/[^\n]/g, '') + source.slice(match[0].length) : source;
}

/** 解析课文；语法错误时抛出，由调用方报成检查问题 */
export function parseMdx(source: string): Root {
  return fromMarkdown(blankFrontmatter(source), {
    extensions: [mdxjs()],
    mdastExtensions: [mdxFromMarkdown()],
  });
}

/** 带 JS 语法树的节点：{…} 表达式和 import / export */
const ESTREE_NODES = new Set(['mdxFlowExpression', 'mdxTextExpression', 'mdxjsEsm']);

/** 在 JS 语法树里找指定名字的 JSX 元素，返回各自的行号（取不到时用所在节点的行号） */
function jsxInEstree(estree: unknown, name: string, fallbackLine: number): number[] {
  const lines: number[] = [];
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (typeof value !== 'object' || value === null) return;
    const node = value as {
      type?: unknown;
      openingElement?: { name?: { type?: unknown; name?: unknown } };
      loc?: { start?: { line?: number } };
    };
    if (
      node.type === 'JSXElement' &&
      node.openingElement?.name?.type === 'JSXIdentifier' &&
      node.openingElement.name.name === name
    ) {
      lines.push(node.loc?.start?.line ?? fallbackLine);
    }
    for (const [key, child] of Object.entries(value)) {
      if (key !== 'loc' && key !== 'range' && key !== 'position') walk(child);
    }
  };
  walk(estree);
  return lines;
}

/**
 * 写在 {…} 表达式或 export 里的组件：语法树上它不是 JSX 节点，按标签读属性的检查会漏掉，
 * 返回这些组件所在的行号，由调用方报出。
 */
export function componentsInScript(tree: unknown, name: string): number[] {
  const lines: number[] = [];
  const visit = (node: unknown) => {
    const { type, data, position } = node as {
      type?: string;
      data?: { estree?: unknown };
      position?: { start?: { line?: number } };
    };
    if (type !== undefined && ESTREE_NODES.has(type)) {
      lines.push(...jsxInEstree(data?.estree, name, position?.start?.line ?? 0));
    }
    childrenOf(node).forEach(visit);
  };
  visit(tree);
  return lines;
}
