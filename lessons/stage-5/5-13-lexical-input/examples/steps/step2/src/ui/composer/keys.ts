import {
  COMMAND_PRIORITY_HIGH,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_DOWN_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  mergeRegister,
  type LexicalEditor,
} from 'lexical';

export interface KeyActions {
  isMenuOpen: () => boolean;
  move: (step: 1 | -1) => void;
  /** 选中高亮的那条建议 */
  confirm: () => void;
  dismiss: () => void;
  submit: () => void;
}

// #region composing
/** 这次按键属于输入法。组合刚结束的那一次回车，有的浏览器只留下 keyCode 229 */
const isComposingKey = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;
// #endregion composing

// #region keys
export function registerKeys(editor: LexicalEditor, actions: KeyActions): () => void {
  const whenOpen = (act: () => void) => (event: KeyboardEvent) => {
    if (!actions.isMenuOpen()) return false;
    event.preventDefault();
    act();
    return true;
  };
  const onEnter = (event: KeyboardEvent | null) => {
    // 返回 false，交给下一个处理者：Lexical 会插入换行
    if (!event || event.shiftKey) return false;
    event.preventDefault();
    if (event.repeat) return true;
    if (actions.isMenuOpen()) actions.confirm();
    else actions.submit();
    return true;
  };
  return mergeRegister(
    // 返回 true 表示处理完了：后面的回车、方向键命令都不再派发，按键留给输入法
    editor.registerCommand(KEY_DOWN_COMMAND, isComposingKey, COMMAND_PRIORITY_HIGH),
    editor.registerCommand(
      KEY_ARROW_DOWN_COMMAND,
      whenOpen(() => actions.move(1)),
      COMMAND_PRIORITY_HIGH,
    ),
    editor.registerCommand(
      KEY_ARROW_UP_COMMAND,
      whenOpen(() => actions.move(-1)),
      COMMAND_PRIORITY_HIGH,
    ),
    editor.registerCommand(KEY_ESCAPE_COMMAND, whenOpen(actions.dismiss), COMMAND_PRIORITY_HIGH),
    editor.registerCommand(KEY_ENTER_COMMAND, onEnter, COMMAND_PRIORITY_HIGH),
  );
}
// #endregion keys
