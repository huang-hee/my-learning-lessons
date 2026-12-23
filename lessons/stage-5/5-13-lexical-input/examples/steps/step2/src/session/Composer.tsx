import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin';
import { $createParagraphNode, $getRoot, HISTORY_PUSH_TAG } from 'lexical';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { $compose } from '../ui/composer/markdown.ts';
import { registerMenu, type MenuHandle } from '../ui/composer/menu.ts';
import { registerPaste } from '../ui/composer/paste.ts';
import { renameReferences, trackReferenceStates } from '../ui/composer/reference-states.ts';
import { $referencedIds, ReferenceNode } from '../ui/composer/reference.ts';
import { StructureNode } from '../ui/composer/structure.ts';
import { optionId, SuggestionList } from '../ui/composer/SuggestionList.tsx';
import { keepCaretOutside } from '../ui/composer/reference-caret.ts';
import type { Attachment, Menu } from '../ui/composer/types.ts';
import { suggest, type CommandContext } from './commands.ts';
import { findDocument, type PolicyDocument } from './documents.ts';
import { attachDraft } from './draft-store.ts';
import { checkReferences, type CheckedReference } from './gateway.ts';

export interface OutgoingMessage {
  text: string;
  documents: PolicyDocument['document'][];
  attachments: { name: string; size: number }[];
}

interface Props extends Omit<CommandContext, 'clear'> {
  draftKey: string;
  /** 正在核对和发送。这段时间切走会话，编辑器也要留着，发完才能清掉草稿 */
  onSending: (sending: boolean) => void;
  onSend: (message: OutgoingMessage) => void;
}

const problemText = { deleted: '已删除', forbidden: '没有权限' };

export function Composer(props: Props) {
  return (
    <LexicalComposer
      initialConfig={{
        namespace: 'policy-composer',
        nodes: [ReferenceNode, StructureNode],
        onError: (error: Error) => {
          throw error;
        },
      }}
    >
      <Editor {...props} />
    </LexicalComposer>
  );
}

function Editor({ draftKey, sessions, switchTo, onSending, onSend }: Props) {
  const [editor] = useLexicalComposerContext();
  const [menu, setMenu] = useState<Menu | null>(null);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [broken, setBroken] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const handle = useRef<MenuHandle>(null);
  const states = useRef<ReturnType<typeof trackReferenceStates>>(null);
  const draft = useRef<ReturnType<typeof attachDraft>>(null);
  const id = useId();
  const listId = `${id}-suggestions`;

  function clear() {
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        $getRoot().clear().append(paragraph);
        paragraph.select();
      },
      { tag: HISTORY_PUSH_TAG, discrete: true },
    );
  }

  function changeFiles(next: Attachment[]) {
    setFiles(next);
    // 长文字存进草稿；图片和文件放不进 localStorage，只留在这个页面里
    draft.current?.setTexts(
      next.flatMap(({ name, text }) => (text === undefined ? [] : [{ name, text }])),
    );
  }

  // #region check
  /** 把核对结果画到标签上，返回不能用的那几个 */
  function applyChecked(checked: CheckedReference[]) {
    renameReferences(editor, new Map(checked.map(({ id, label }) => [id, label])));
    states.current?.show(new Map(checked.map(({ id, state }) => [id, state])));
    return checked.filter(({ state }) => state !== 'ok');
  }

  /** 核对期间编辑器只读，附件也不能动：核对的是哪一份，发出的就是哪一份 */
  function lock(locked: boolean) {
    // 只读的编辑区会失去焦点。等 React 改完 contentEditable，再决定要不要还回去
    flushSync(() => {
      setSending(locked);
      editor.setEditable(!locked);
      onSending(locked);
    });
    if (!locked && document.activeElement === document.body) editor.focus();
  }

  async function send() {
    if (editor.isComposing() || !editor.isEditable()) return;
    const ids = editor.read($referencedIds);
    if (!editor.read($compose).text && files.length === 0) {
      setNotice('请先输入差旅问题。');
      return;
    }
    lock(true);
    setNotice('正在核对引用…');
    try {
      const bad = applyChecked(await checkReferences(ids));
      if (bad.length > 0) {
        const names = bad.map(
          ({ label, state }) => `${label}（${problemText[state as 'deleted']}）`,
        );
        setNotice(`没有发送：${names.join('、')}。删掉或换一份再试。`);
        return;
      }
      // 核对时标签可能换了新名字，这时再读；内容没有变
      const { text, downgraded } = editor.read($compose);
      onSend({
        text,
        documents: ids.flatMap((refId) => findDocument(refId)?.document ?? []),
        attachments: files.map(({ name, size }) => ({ name, size })),
      });
      clear();
      changeFiles([]);
      setNotice(downgraded ? '已发送。这条消息的格式没能保留，改成了纯文字。' : '已发送。');
    } catch {
      setNotice('没有连上服务端，引用没能核对，草稿还在。');
    } finally {
      lock(false);
    }
  }
  // #endregion check

  // #region wire
  const submit = useEffectEvent(() => void send());
  const attach = useEffectEvent((added: Attachment[]) => changeFiles([...files, ...added]));
  const suggestFor = useEffectEvent((term: string) => suggest(term, { sessions, switchTo, clear }));
  useEffect(() => {
    const registered = registerMenu(editor, {
      suggest: (term) => suggestFor(term),
      show: setMenu,
      submit: () => submit(),
    });
    handle.current = registered;
    const offPaste = registerPaste(editor, {
      lookup: findDocument,
      attach: (added) => attach(added),
    });
    const offCaret = keepCaretOutside(editor);
    return () => {
      registered.dispose();
      offPaste();
      offCaret();
    };
  }, [editor]);
  // #endregion wire

  // #region draft
  const checkRestored = useEffectEvent(async () => {
    try {
      applyChecked(await checkReferences(editor.read($referencedIds)));
    } catch {
      // 恢复草稿时连不上服务端不打扰用户，发送之前还会再核对一次
    }
  });
  useEffect(() => {
    const tracker = trackReferenceStates(editor);
    states.current = tracker;
    const attached = attachDraft(editor, draftKey, {
      onTexts: (texts) =>
        setFiles(texts.map((one) => ({ ...one, size: new Blob([one.text]).size }))),
      onBroken: setBroken,
      onSaveFailed: () => setNotice('本机存储写不进去，草稿没有存下来，刷新之后会丢。'),
    });
    draft.current = attached;
    void checkRestored();
    return () => {
      attached.detach();
      tracker.dispose();
    };
  }, [editor, draftKey]);
  // #endregion draft

  return (
    <div className="composer">
      <p id={`${id}-help`} className="hint">
        输入 <kbd>@</kbd> 引用制度，在开头或空格后输入 <kbd>/</kbd> 用命令。<kbd>Enter</kbd> 发送，
        <kbd>Shift</kbd> + <kbd>Enter</kbd> 换行。
      </p>
      <div className="editing">
        <PlainTextPlugin
          contentEditable={
            <ContentEditable
              className="editor"
              role="textbox"
              aria-multiline
              aria-label="差旅问题"
              aria-describedby={`${id}-help`}
              aria-autocomplete="list"
              aria-controls={listId}
              aria-activedescendant={
                menu?.choices.length ? optionId(listId, menu.index) : undefined
              }
              spellCheck={false}
            />
          }
          placeholder={
            <span className="placeholder" aria-hidden="true">
              例如：请核对@差旅制度 里的住宿上限。
            </span>
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
        <SuggestionList
          id={listId}
          menu={menu}
          onChoose={(choice) => handle.current?.choose(choice)}
        />
      </div>
      {files.length > 0 && (
        <ul className="files" aria-label="附件">
          {files.map((file, index) => (
            <li key={`${file.name}/${index}`}>
              {file.name}
              <span>{Math.ceil(file.size / 1024)} KB</span>
              <button
                type="button"
                aria-label={`移除 ${file.name}`}
                disabled={sending}
                onClick={() => changeFiles(files.filter((_, at) => at !== index))}
              >
                移除
              </button>
            </li>
          ))}
        </ul>
      )}
      {files.some(({ text }) => text === undefined) && (
        <p className="hint">图片和文件不进草稿，刷新或切换会话之后要重新添加。</p>
      )}
      <div className="actions">
        <button type="button" className="primary" disabled={sending} onClick={() => void send()}>
          发送
        </button>
        <p role="status">{notice}</p>
      </div>
      {broken.length > 0 && (
        <details className="broken" open>
          <summary>上次的草稿读不出来，原文在这里</summary>
          {broken.map((raw, index) => (
            <pre key={index}>{raw}</pre>
          ))}
          <button
            type="button"
            onClick={() => {
              draft.current?.forgetBroken();
              setBroken([]);
            }}
          >
            不要了
          </button>
        </details>
      )}
      <HistoryPlugin />
    </div>
  );
}
