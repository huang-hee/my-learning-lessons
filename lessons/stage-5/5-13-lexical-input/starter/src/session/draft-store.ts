import type { LexicalEditor } from 'lexical';

/** 粘贴的长文字。它变成了附件，但仍是用户写的内容，跟着草稿走 */
export interface LongText {
  name: string;
  text: string;
}

export interface DraftEvents {
  /** 恢复出来的长文字 */
  onTexts: (texts: LongText[]) => void;
  /** 读不出来的草稿，每一份都是原文 */
  onBroken: (raws: string[]) => void;
  onSaveFailed: () => void;
}

// #region format
// #endregion format

// #region restore
// #endregion restore

// #region clear
// #endregion clear

// #region save
// #endregion save

// #region open
// #endregion open

// #region attach
/** 第二步：恢复草稿，之后自动保存 */
export function attachDraft(editor: LexicalEditor, key: string, events: DraftEvents) {
  void editor;
  void key;
  void events;
  return {
    /** 长文字附件变了，和正文一起存 */
    setTexts(next: LongText[]) {
      void next;
    },
    /** 用户不要那些读不出来的原文了 */
    forgetBroken() {},
    /** 离开这个编辑器：存下最后的改动，停止监听 */
    detach() {},
  };
}
// #endregion attach
