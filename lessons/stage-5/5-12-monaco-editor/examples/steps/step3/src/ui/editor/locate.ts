import type { ASTNode } from 'monaco-editor/languages/features/json/register.js';
import type { Problem } from '../editor-types.ts';
import { parseJson, rangeOf, syntaxProblem, type Model, type Placed } from './json-tree.ts';

// #region pointer
/** 按 JSON Pointer（/nights、/items/0/name）找到语法树里的节点，找不到时停在最近的上一层 */
function nodeAt(root: ASTNode, pointer: string): ASTNode {
  let node = root;
  for (const part of pointer.split('/').slice(1)) {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~');
    let next: ASTNode | undefined;
    if (node.type === 'object') {
      const property = node.properties.find((one) => one.keyNode.value === key);
      next = property?.valueNode ?? property;
    } else if (node.type === 'array') next = node.items[Number(key)];
    if (!next) return node;
    node = next;
  }
  return node;
}
// #endregion pointer

// #region place
/** 给每个问题找到要画波浪线的范围 */
export async function placeProblems(model: Model, problems: readonly Problem[]): Promise<Placed[]> {
  if (problems.length === 0) return [];
  if (model.getLanguageId() !== 'json')
    return problems.map((problem) => ({
      ...problem,
      range: rangeOf(model, problem.start ?? 0, problem.end ?? 0),
    }));

  const parsed = await parseJson(model);
  if (model.isDisposed()) return [];
  const broken = syntaxProblem(parsed);
  if (broken) return [broken];
  return problems.map((problem) => {
    const node = parsed.root && nodeAt(parsed.root, problem.pointer ?? '');
    const [start, end] = node ? [node.offset, node.offset + node.length] : [0, 1];
    return { ...problem, range: rangeOf(model, start, end) };
  });
}
// #endregion place
