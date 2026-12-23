import {
  BLUR_COMMAND,
  COMMAND_PRIORITY_HIGH,
  COMPOSITION_START_COMMAND,
  mergeRegister,
  PASTE_TAG,
  type LexicalEditor,
} from 'lexical';
import { applyChoice } from './insert.ts';
import { registerKeys } from './keys.ts';
import { createRemote } from './remote.ts';
import { $getTrigger, sameTrigger } from './trigger.ts';
import type { Choice, LoadChoices, Menu, Trigger } from './types.ts';

export interface MenuOptions {
  /** 查询词对应的建议：现成的数组，或者一个去服务端取的函数。返回空数组就不打开 */
  suggest: (term: string) => Choice[] | LoadChoices;
  show: (menu: Menu | null) => void;
  submit: () => void;
}

export interface MenuHandle {
  choose: (choice: Choice) => void;
  dispose: () => void;
}

export function registerMenu(editor: LexicalEditor, options: MenuOptions): MenuHandle {
  let menu: Menu | null = null;
  /** 按 Esc 关掉的，或者粘贴带进来的查询词，继续打字之前不再打开 */
  let ignored: Trigger | null = null;

  function set(next: Menu | null) {
    if (next === menu) return;
    menu = next;
    options.show(next);
  }
  const remote = createRemote((result) => {
    if (menu) set({ ...menu, ...result, index: 0 });
  });
  function close() {
    remote.cancel();
    set(null);
    return false;
  }

  // #region follow
  function follow(trigger: Trigger | null) {
    if (!sameTrigger(ignored, trigger)) ignored = null;
    if (!trigger || ignored) return close();
    if (sameTrigger(menu?.trigger ?? null, trigger)) return;
    const found = options.suggest(trigger.term);
    if (typeof found === 'function') {
      set({ trigger, status: 'loading', choices: [], index: 0 });
      remote.search(found);
      return;
    }
    remote.cancel();
    set(found.length ? { trigger, status: 'ready', choices: found, index: 0 } : null);
  }

  const offUpdate = editor.registerUpdateListener(({ editorState, tags }) => {
    const root = editor.getRootElement();
    if (editor.isComposing() || !root || root.ownerDocument.activeElement !== root) {
      close();
      return;
    }
    const trigger = editorState.read($getTrigger);
    if (tags.has(PASTE_TAG)) ignored = trigger;
    follow(trigger);
  });
  // #endregion follow

  function choose(choice: Choice) {
    if (!menu) return;
    const { trigger } = menu;
    close();
    applyChoice(editor, trigger, choice);
  }

  const off = mergeRegister(
    offUpdate,
    registerKeys(editor, {
      isMenuOpen: () => menu !== null,
      move(step) {
        if (!menu?.choices.length) return;
        const { length } = menu.choices;
        set({ ...menu, index: (menu.index + step + length) % length });
      },
      // 还在加载或没有结果时没有可选的，这次回车就当没按，不会误发
      confirm() {
        const choice = menu?.choices[menu.index];
        if (choice) choose(choice);
      },
      dismiss() {
        ignored = menu?.trigger ?? null;
        close();
      },
      submit: options.submit,
    }),
    editor.registerCommand(COMPOSITION_START_COMMAND, close, COMMAND_PRIORITY_HIGH),
    editor.registerCommand(BLUR_COMMAND, close, COMMAND_PRIORITY_HIGH),
  );
  return {
    choose,
    dispose() {
      off();
      remote.cancel();
    },
  };
}
