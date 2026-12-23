import { $createTextNode, TextNode, type EditorConfig } from 'lexical';
import type { Reference } from './types.ts';

// #region node
export class ReferenceNode extends TextNode {
  override $config() {
    return this.config('reference', { extends: TextNode });
  }

  override createDOM(config: EditorConfig): HTMLElement {
    const element = super.createDOM(config);
    element.classList.add('reference');
    return element;
  }
}

/** 第二步：现在只是一段普通文字，没有记下是哪份文档 */
export function $createReference({ label }: Reference): TextNode {
  return $createTextNode(`@${label}`);
}

export const $referenceId = (node: ReferenceNode): string => node.getTextContent();
// #endregion node

// #region read
export function $referencedIds(): string[] {
  // 第二步：把引用的 id 读出来
  return [];
}
// #endregion read
