import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin';
import { $createParagraphNode, $getRoot } from 'lexical';
import { useCallback, useEffect, useId, useState } from 'react';
import { registerMenus, type Menu } from './menus.ts';
import type { RequestPreview } from './options.ts';
import { $readRequest, referenceNodes } from './reference.ts';

const config = {
  namespace: 'policy-composer',
  nodes: referenceNodes,
  onError: (error: Error) => {
    throw error;
  },
};

function Composer() {
  const [editor] = useLexicalComposerContext();
  const [menu, showMenu] = useState<Menu | null>(null);
  const [request, setRequest] = useState<RequestPreview | null>(null);
  const [snapshot, setSnapshot] = useState('');
  const [status, setStatus] = useState('');
  const id = useId();
  const menuId = `${id}-suggestions`;
  const optionId = (index: number) => `${menuId}-${index}`;
  const submit = useCallback(() => {
    if (editor.isComposing()) return;
    const next = editor.getEditorState().read($readRequest);
    if (!next.text) {
      setStatus('请先输入差旅问题。');
      return;
    }
    setRequest(next);
    setStatus('已生成本机预览。');
  }, [editor]);

  useEffect(() => registerMenus(editor, showMenu, submit), [editor, submit]);

  // #region draft
  function saveDraft() {
    if (editor.isComposing()) return;
    setSnapshot(JSON.stringify(editor.getEditorState().toJSON()));
    setStatus('已保存本页草稿快照。');
  }

  function restoreDraft() {
    const state = editor.parseEditorState(snapshot);
    editor.setEditorState(state);
    setStatus('已恢复草稿和引用。');
  }

  // #endregion draft

  function clearDraft() {
    editor.update(() => {
      const root = $getRoot().clear();
      root.append($createParagraphNode());
      root.selectEnd();
    });
    editor.focus();
    setStatus('编辑区已清空。');
  }

  return (
    <>
      <section className="panel compose" aria-labelledby={`${id}-heading`}>
        <h2 id={`${id}-heading`}>编写核对问题</h2>
        <p id={`${id}-help`} className="hint">
          输入 <kbd>@</kbd> 选制度，输入 <kbd>/</kbd> 选模板。方向键切换，<kbd>Enter</kbd>{' '}
          确认或预览，<kbd>Esc</kbd> 关闭，<kbd>Shift</kbd> + <kbd>Enter</kbd> 换行。
        </p>
        <div className="editing">
          <PlainTextPlugin
            contentEditable={
              <ContentEditable
                className="editor"
                role="combobox"
                aria-label="差旅问题"
                aria-describedby={`${id}-help`}
                aria-autocomplete="list"
                aria-controls={menuId}
                aria-expanded={menu !== null}
                aria-activedescendant={menu ? optionId(menu.index) : undefined}
                spellCheck={false}
              />
            }
            placeholder={
              <span className="placeholder" aria-hidden="true">
                例如：请核对这次差旅的每晚住宿上限。
              </span>
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
          <ul
            id={menuId}
            className="suggestions"
            role="listbox"
            aria-label="输入建议"
            hidden={!menu}
          >
            {menu?.trigger.choices.map((option, index) => (
              <li
                key={option.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === menu.index}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => menu.choose(option)}
              >
                <strong>{option.label}</strong>
                <span>{option.detail}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="actions">
          <button type="button" className="primary" onClick={submit}>
            预览请求
          </button>
          <button type="button" onClick={saveDraft}>
            保存草稿
          </button>
          <button type="button" onClick={restoreDraft} disabled={!snapshot}>
            恢复草稿
          </button>
          <button type="button" onClick={clearDraft}>
            清空
          </button>
        </div>
        <p className="status" role="status">
          {status}
        </p>
        {snapshot && (
          <details>
            <summary>查看草稿快照</summary>
            <pre>{snapshot}</pre>
          </details>
        )}
        <HistoryPlugin />
      </section>
      <section className="panel result" aria-labelledby={`${id}-result`}>
        <h2 id={`${id}-result`}>请求预览</h2>
        {request ? (
          <>
            <p className="request-text" aria-label="请求正文">
              {request.text}
            </p>
            <h3>引用文档</h3>
            {request.documents.length ? (
              <ul aria-label="引用文档">
                {request.documents.map((document) => (
                  <li key={`${document.docId}/${document.version}`}>
                    <code>
                      {document.kbId} / {document.docId} / v{document.version}
                    </code>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hint">没有引用文档</p>
            )}
            <details>
              <summary>查看请求 JSON</summary>
              <pre>{JSON.stringify(request, null, 2)}</pre>
            </details>
          </>
        ) : (
          <p className="hint">完成编辑后，生成一份本机预览。</p>
        )}
      </section>
    </>
  );
}

export function App() {
  return (
    <main>
      <header className="page-heading">
        <p>Agent 工作台 · 差旅管理</p>
        <h1>差旅制度核对</h1>
        <div className="context">
          <span>
            <strong>住宿上限 650 元/晚</strong> · 差旅知识库 · 差旅制度 v2
          </span>
          <span>本地教学数据</span>
        </div>
      </header>
      <div className="workspace">
        <LexicalComposer initialConfig={config}>
          <Composer />
        </LexicalComposer>
      </div>
    </main>
  );
}
