import { $create, DecoratorNode, type LexicalNode } from 'lexical';
import type { ReactNode } from 'react';

// #region pill
/** 装饰节点：里面是一个 React 组件，对编辑器来说是一个整体 */
export class PillNode extends DecoratorNode<ReactNode> {
  override $config() {
    return this.config('pill', { extends: DecoratorNode });
  }

  override createDOM(): HTMLElement {
    return document.createElement('span');
  }

  override updateDOM(): boolean {
    return false;
  }

  override decorate(): ReactNode {
    return <button type="button">@差旅制度 v2</button>;
  }
}
// #endregion pill

export const $createPill = (): LexicalNode => $create(PillNode);
