import { $getRoot, type LexicalEditor, type SerializedEditorState } from 'lexical';
import { addBroken, forgetBroken, oldDraftKey, readBroken } from './draft-slots.ts';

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
interface Saved {
  format: 2;
  editor: SerializedEditorState;
  texts: LongText[];
}
/** 格式 1 只有编辑器内容，没有长文字 */
type OldSaved = { format: 1; editor: SerializedEditorState };

const isLongText = (value: LongText) =>
  typeof value?.name === 'string' && typeof value.text === 'string';

/** 旧格式转成现在的格式。不认识的格式抛出异常，由调用方留住原文 */
function upgrade(saved: Saved | OldSaved): Saved {
  if (saved.format === 1) return { format: 2, editor: saved.editor, texts: [] };
  if (saved.format === 2 && saved.texts.every(isLongText)) return saved;
  throw new Error('不认识的草稿格式');
}
// #endregion format

// #region restore
/** 读不出来时抛出异常，包括遇到不认识的节点类型 */
function parse(editor: LexicalEditor, raw: string) {
  const saved = upgrade(JSON.parse(raw) as Saved | OldSaved);
  return { state: editor.parseEditorState(saved.editor), texts: saved.texts };
}

/** 恢复编辑器内容，返回草稿里的长文字 */
function restore(editor: LexicalEditor, raw: string): LongText[] {
  const { state, texts } = parse(editor, raw);
  editor.setEditorState(state);
  return texts;
}
// #endregion restore

// #region clear
/** 内容清空了，例如刚发送完。两个键都删掉，不然下次打开会读到旧键里的那一份 */
function clearDraft(editor: LexicalEditor, key: string) {
  localStorage.removeItem(key);
  const old = oldDraftKey(key);
  const raw = old === null ? null : localStorage.getItem(old);
  if (old === null || raw === null) return;
  try {
    parse(editor, raw);
  } catch {
    // 新键里的草稿是好的，所以旧键坏了还没有告诉过用户。另存之后才能删
    addBroken(key, raw);
  }
  localStorage.removeItem(old);
}

// #endregion clear

// #region save
/** from 是这份草稿读自哪些键。新内容写成功之后，才删掉其中的旧键 */
function save(editor: LexicalEditor, key: string, from: string[], texts: LongText[]) {
  const state = editor.getEditorState();
  const empty = state.read(() => $getRoot().getTextContent()) === '';
  if (empty && texts.length === 0) {
    clearDraft(editor, key);
    return;
  }
  localStorage.setItem(key, JSON.stringify({ format: 2, editor: state.toJSON(), texts }));
  from.filter((name) => name !== key).forEach((name) => localStorage.removeItem(name));
}

/** 停下来一会儿才写。flush 不等，但没有新改动时什么也不做 */
function createSaver(write: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    write();
  }
  return {
    flush,
    schedule() {
      clearTimeout(timer);
      timer = setTimeout(flush, 300);
    },
  };
}
// #endregion save

// #region open
/** 先读新键，没有或者读不出来，再读旧键。读不出来的另存一份，不然下一次自动保存会盖掉它 */
function openDraft(editor: LexicalEditor, key: string) {
  const from: string[] = [];
  const stuck: { name: string; raw: string }[] = [];
  for (const name of [key, oldDraftKey(key)]) {
    const raw = name === null ? null : localStorage.getItem(name);
    if (name === null || raw === null) continue;
    try {
      const texts = restore(editor, raw);
      return { texts, from: [...from, name], stuck, broken: readBroken(key) };
    } catch {
      from.push(name);
    }
    try {
      addBroken(key, raw);
      localStorage.removeItem(name);
    } catch {
      // 存储写满，另存不了，原文只剩这一份
      stuck.push({ name, raw });
    }
  }
  return { texts: [], from, stuck, broken: readBroken(key) };
}

function openSafely(editor: LexicalEditor, key: string): ReturnType<typeof openDraft> {
  try {
    return openDraft(editor, key);
  } catch {
    // 浏览器禁用了本机存储，连读都会抛出异常。当作没有草稿，保存时再提示
    return { texts: [], from: [], stuck: [], broken: [] };
  }
}
// #endregion open

// #region attach
/** 恢复草稿，之后自动保存。关页面、切换会话时马上存 */
export function attachDraft(editor: LexicalEditor, key: string, events: DraftEvents) {
  const { from, broken, ...opened } = openSafely(editor, key);
  let { texts, stuck } = opened;
  events.onTexts(texts);
  events.onBroken([...broken, ...stuck.map(({ raw }) => raw)]);
  if (stuck.length > 0) events.onSaveFailed();
  const saver = createSaver(() => {
    try {
      // 有原文挪不动时不再保存：宁可存不下新写的，也不盖掉唯一的原文
      if (stuck.length > 0) throw new Error('原文还没有挪走');
      save(editor, key, from, texts);
    } catch {
      events.onSaveFailed();
    }
  });
  const offUpdate = editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => {
    // 只是移动光标，内容没有变
    if (dirtyElements.size > 0 || dirtyLeaves.size > 0) saver.schedule();
  });
  window.addEventListener('pagehide', saver.flush);
  return {
    setTexts(next: LongText[]) {
      texts = next;
      saver.schedule();
    },
    /** 用户不要那些原文了，自动保存也可以恢复 */
    forgetBroken() {
      forgetBroken(key);
      stuck.forEach(({ name }) => localStorage.removeItem(name));
      stuck = [];
      saver.schedule();
    },
    detach() {
      saver.flush();
      offUpdate();
      window.removeEventListener('pagehide', saver.flush);
    },
  };
}
// #endregion attach
