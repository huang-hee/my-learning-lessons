import {
  $addUpdateTag,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  KEY_DOWN_COMMAND,
  PASTE_COMMAND,
  PASTE_TAG,
  type LexicalEditor,
} from 'lexical';

// #region input-policy
export function composingKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

export function registerInputPolicy(editor: LexicalEditor): () => void {
  const offKey = editor.registerCommand(KEY_DOWN_COMMAND, composingKey, COMMAND_PRIORITY_HIGH);
  const offPaste = editor.registerCommand(
    PASTE_COMMAND,
    (event) => {
      if (!('clipboardData' in event) || !event.clipboardData) return false;
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return false;

      event.preventDefault();
      if (editor.isComposing()) return true;
      $addUpdateTag(PASTE_TAG);
      const text = event.clipboardData.getData('text/plain');
      if (text) selection.insertRawText(text.replace(/\r\n?/gu, '\n'));
      return true;
    },
    COMMAND_PRIORITY_HIGH,
  );

  return () => {
    offKey();
    offPaste();
  };
}
// #endregion input-policy
