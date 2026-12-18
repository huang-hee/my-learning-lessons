import { useCallback, useRef, useState } from 'react';
import { EditorHost, type Loader, type Mode } from './EditorHost.tsx';
import { policy, sample, savedExample, validateDraft } from './parameters.ts';
import './style.css';

const initial = sample(savedExample.nightlyLimitYuan);

export function App({ load }: { load?: Loader }) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [diagnostics, setDiagnostics] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const latest = useRef(initial);
  const openButton = useRef<HTMLButtonElement>(null);

  const changeDraft = useCallback((text: string) => {
    latest.current = text;
    setDraft(text);
    setNotice(null);
  }, []);

  function chooseMode(next: Mode | null) {
    if (next === mode) return;
    setDiagnostics([]);
    setMode(next);
    if (next === null) openButton.current?.focus();
  }

  // #region save
  function save() {
    const text = latest.current;
    const error = validateDraft(text);
    if (error) {
      setNotice({ text: error, error: true });
      return;
    }
    setSaved(text);
    setNotice({ text: '参数已保存到本页。', error: false });
  }
  // #endregion save

  const dirty = draft !== saved;

  return (
    <main className="desk">
      <header className="desk-header">
        <div>
          <p className="eyebrow">工具参数</p>
          <h1>差旅通知草稿</h1>
        </div>
        <span className="pill">本地演练</span>
      </header>
      <div className="layout">
        <aside className="policy" aria-labelledby="source-title">
          <h2 id="source-title">制度依据</h2>
          <p className="source">差旅与报销 · 住宿标准</p>
          <blockquote>
            住宿每晚最高报销 <strong>{policy.limit} 元</strong>。
          </blockquote>
          <dl>
            <div>
              <dt>知识库</dt>
              <dd>{policy.kbId}</dd>
            </div>
            <div>
              <dt>文档</dt>
              <dd>{policy.documentId}</dd>
            </div>
            <div>
              <dt>引用版本</dt>
              <dd>第 {policy.version} 版</dd>
            </div>
          </dl>
        </aside>
        <section className="workbench" aria-labelledby="tool-title">
          <header className="tool-header">
            <div>
              <h2 id="tool-title">生成通知的参数</h2>
              <code>draft_travel_notice</code>
            </div>
            <p className={`pill ${dirty ? 'dirty' : ''}`}>
              {dirty ? '有未保存改动' : '与已保存一致'}
            </p>
          </header>
          <div className="toolbar" aria-label="编辑操作">
            <button
              ref={openButton}
              aria-pressed={mode === 'edit'}
              onClick={() => chooseMode('edit')}
            >
              编辑 JSON
            </button>
            <button aria-pressed={mode === 'diff'} onClick={() => chooseMode('diff')}>
              比较改动
            </button>
            {mode && <button onClick={() => chooseMode(null)}>关闭编辑区</button>}
          </div>
          {mode === 'diff' && (
            <div className="diff-label">
              <strong>已保存 → 草稿</strong>
              <span>只读对比 · 窄屏使用行内差异</span>
            </div>
          )}
          {mode === 'edit' && (
            <div className="samples">
              <button onClick={() => changeDraft(sample(650))}>填入 650 元</button>
              <button onClick={() => changeDraft(sample(980))}>填入 980 元</button>
            </div>
          )}
          <div className="editor-area">
            {mode ? (
              <EditorHost
                key={mode}
                mode={mode}
                saved={saved}
                draft={draft}
                load={load}
                onDraftChange={changeDraft}
                onDiagnostics={setDiagnostics}
              />
            ) : (
              <pre aria-label="已保存参数">{saved}</pre>
            )}
          </div>
          <div className="feedback">
            {mode === 'edit' && (
              <div aria-live="polite">
                <strong>
                  {diagnostics.length
                    ? `编辑器诊断 · ${diagnostics.length} 项错误`
                    : '编辑器诊断 · 暂无错误'}
                </strong>
                {diagnostics.length > 0 && (
                  <ul>
                    {diagnostics.map((message, index) => (
                      <li key={index}>{message}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <div className="actions">
              <button className="primary" disabled={!dirty || mode !== 'edit'} onClick={save}>
                保存参数
              </button>
              {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
