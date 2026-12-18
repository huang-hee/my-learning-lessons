import type { LexicalEditor } from 'lexical';

export function composingKey(_event: KeyboardEvent): boolean {
  void _event;
  return false;
}

export function registerInputPolicy(_editor: LexicalEditor): () => void {
  void _editor;
  // 练习第三步接管输入法按键和剪贴板命令。
  return () => {};
}
