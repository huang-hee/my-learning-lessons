import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState, type Ref } from 'react';
import type { EditorSession } from './editor/session.ts';
import { loadEditor } from './editor-loader.ts';
import type { CheckResult, EditorFile, Problem } from './editor-types.ts';
import { useDarkMode } from './use-dark-mode.ts';

// #region host-types
export interface EditorHandle {
  read: (name: string) => string;
  write: (name: string, text: string) => void;
  report: (name: string, problems: readonly Problem[]) => void;
  focus: () => void;
}

interface Props {
  ref: Ref<EditorHandle>;
  files: readonly EditorFile[];
  active: string;
  /** 给了就显示它和草稿的差异 */
  compareWith?: string;
  drafts: Readonly<Record<string, string>>;
  readOnly: boolean;
  onDraft: (name: string, text: string) => void;
  onProblems: (name: string, result: CheckResult) => void;
}
// #endregion host-types

export function EditorHost(props: Props) {
  const { ref, files, active, compareWith, drafts, readOnly, onDraft, onProblems } = props;
  const box = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const session = useRef<EditorSession | null>(null);
  /** 正在普通文本框里打字时的光标位置，编辑器加载完接着用 */
  const caret = useRef<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const dark = useDarkMode();

  // #region effect-events
  const currentTexts = useEffectEvent(() => drafts);
  const sync = useEffectEvent(onDraft);
  const publish = useEffectEvent(onProblems);
  // #endregion effect-events

  // #region load-effect
  useEffect(() => {
    let closed = false;
    let opened: EditorSession | null = null;
    async function open() {
      try {
        const { openSession } = await loadEditor();
        if (closed || !box.current) return;
        opened = openSession(box.current, {
          files,
          texts: currentTexts(),
          onSync: (name, text) => sync(name, text),
          onProblems: (name, result) => publish(name, result),
        });
        session.current = opened;
        setStatus('ready');
      } catch {
        if (!closed) setStatus('failed');
      }
    }
    void open();
    return () => {
      closed = true;
      opened?.dispose();
      session.current = null;
    };
  }, [attempt, files]);
  // #endregion load-effect

  // #region sync-effects
  useEffect(() => session.current?.setDark(dark), [dark, status]);
  useEffect(() => session.current?.show(active, compareWith), [active, compareWith, status]);
  useEffect(() => session.current?.setReadOnly(readOnly), [active, compareWith, readOnly, status]);
  useEffect(() => {
    if (status === 'ready' && caret.current !== null) session.current?.focus(caret.current);
    caret.current = null;
  }, [status]);
  // #endregion sync-effects

  // #region handle
  useImperativeHandle(ref, () => ({
    read: (name) => session.current?.read(name) ?? drafts[name] ?? '',
    write(name, text) {
      if (session.current) session.current.write(name, text);
      else onDraft(name, text);
    },
    report: (name, problems) => session.current?.report(name, problems),
    focus: () => (session.current ?? textarea.current)?.focus(),
  }));
  // #endregion handle

  return (
    <div className="editor-host">
      <div className="editor-box" ref={box} hidden={status !== 'ready'} />
      {status !== 'ready' && (
        <textarea
          ref={textarea}
          aria-label="文件内容"
          className="plain-editor"
          readOnly={readOnly}
          spellCheck={false}
          value={drafts[active]}
          onChange={(event) => onDraft(active, event.target.value)}
          onSelect={(event) => {
            caret.current = event.currentTarget.selectionStart;
          }}
          onBlur={() => {
            caret.current = null;
          }}
        />
      )}
      {status === 'loading' && (
        <p className="editor-note" role="status">
          正在加载编辑器，可以先在普通文本框里改。
        </p>
      )}
      {status === 'failed' && (
        <p className="editor-note" role="alert">
          编辑器加载失败，先用普通文本框，草稿和保存不受影响。
          <button
            onClick={() => {
              setStatus('loading');
              setAttempt(attempt + 1);
            }}
          >
            重试加载
          </button>
        </p>
      )}
      {status === 'ready' && (
        <p className="editor-note">
          按 <kbd>Tab</kbd> 离开编辑器，缩进用 <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>]</kbd>。
        </p>
      )}
    </div>
  );
}
