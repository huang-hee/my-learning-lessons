import type { LexicalEditor } from 'lexical';

export interface KeyActions {
  isMenuOpen: () => boolean;
  move: (step: 1 | -1) => void;
  /** 选中高亮的那条建议 */
  confirm: () => void;
  dismiss: () => void;
  submit: () => void;
}

// #region composing
// #endregion composing

// #region keys
export function registerKeys(editor: LexicalEditor, actions: KeyActions): () => void {
  void editor;
  void actions;
  // 第一步：注册方向键、Esc 和回车，决定每个按键归谁
  return () => {};
}
// #endregion keys
