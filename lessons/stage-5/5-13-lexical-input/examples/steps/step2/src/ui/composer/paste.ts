import type { LexicalEditor } from 'lexical';
import type { Attachment, Reference } from './types.ts';

export interface PasteOptions {
  /** 按 id 查当前目录，查不到就不是有效的引用 */
  lookup: (id: string) => Reference | undefined;
  attach: (added: Attachment[]) => void;
}

export function registerPaste(editor: LexicalEditor, options: PasteOptions): () => void {
  void editor;
  void options;
  // 第三步：写入自己的剪贴板格式，粘贴时按内容分流
  return () => {};
}
