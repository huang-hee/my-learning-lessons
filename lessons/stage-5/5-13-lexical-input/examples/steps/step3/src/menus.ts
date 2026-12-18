import {
  BLUR_COMMAND,
  COMMAND_PRIORITY_HIGH,
  COMPOSITION_START_COMMAND,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  PASTE_TAG,
  type LexicalEditor,
} from 'lexical';
import { insertChoice } from './edit.ts';
import { composingKey, registerInputPolicy } from './inputPolicy.ts';
import type { Option } from './options.ts';
import { $getTrigger, sameTrigger, type Trigger } from './trigger.ts';

export type Menu = { trigger: Trigger; index: number; choose: (option: Option) => void };

// #region controller
export function registerMenus(
  editor: LexicalEditor,
  show: (menu: Menu | null) => void,
  submit: () => void,
) {
  let menu: Menu | null = null;
  let dismissed: Trigger | null = null;

  function set(next: Menu | null) {
    if (menu === next) return;
    menu = next;
    show(next);
  }

  function open(trigger: Trigger, index = 0) {
    set({
      trigger,
      index,
      choose: (option) => {
        if (!sameTrigger(menu?.trigger ?? null, trigger) || editor.isComposing()) return;
        set(null);
        insertChoice(editor, trigger, option);
      },
    });
  }

  function close() {
    set(null);
    return false;
  }

  const offInput = registerInputPolicy(editor);
  const offUpdate = editor.registerUpdateListener(({ editorState, tags }) => {
    const root = editor.getRootElement();
    if (editor.isComposing() || !root || root.ownerDocument.activeElement !== root) {
      close();
      return;
    }
    const trigger = editorState.read($getTrigger);
    if (tags.has(PASTE_TAG)) dismissed = trigger;
    if (!sameTrigger(dismissed, trigger)) dismissed = null;
    if (!trigger || dismissed) close();
    else if (!sameTrigger(menu?.trigger ?? null, trigger)) open(trigger);
  });
  // #endregion controller

  // #region keys
  function move(event: KeyboardEvent, delta: number): boolean {
    if (!menu || composingKey(event)) return false;
    event.preventDefault();
    const count = menu.trigger.choices.length;
    open(menu.trigger, (menu.index + delta + count) % count);
    return true;
  }

  const offKeys = [
    editor.registerCommand(
      KEY_ARROW_DOWN_COMMAND,
      (event) => move(event, 1),
      COMMAND_PRIORITY_HIGH,
    ),
    editor.registerCommand(KEY_ARROW_UP_COMMAND, (event) => move(event, -1), COMMAND_PRIORITY_HIGH),
    editor.registerCommand(
      KEY_ESCAPE_COMMAND,
      (event) => {
        if (!menu || composingKey(event)) return false;
        event.preventDefault();
        dismissed = menu.trigger;
        close();
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    ),
    editor.registerCommand(
      KEY_ENTER_COMMAND,
      (event) => {
        if (!event || composingKey(event) || event.shiftKey) return false;
        event.preventDefault();
        if (event.repeat) return true;
        if (menu) {
          const choice = menu.trigger.choices[menu.index];
          if (choice) menu.choose(choice);
        } else submit();
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    ),
    editor.registerCommand(COMPOSITION_START_COMMAND, close, COMMAND_PRIORITY_HIGH),
    editor.registerCommand(BLUR_COMMAND, close, COMMAND_PRIORITY_HIGH),
  ];
  return () => {
    offInput();
    offUpdate();
    offKeys.forEach((off) => off());
  };
  // #endregion keys
}
