import { useEffect, useId, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { ActionButton } from './ActionButton.tsx';
import { IconButton } from './IconButton.tsx';

const policy = { knowledgeBase: 'travel', id: 'expense-policy', version: 2, limit: 650 };
type DraftStatus = 'empty' | 'generating' | 'ready' | 'confirmed';

const statusMessage: Record<DraftStatus, string> = {
  empty: '等待生成草稿',
  generating: '正在生成草稿',
  ready: '草稿已生成，等待确认',
  confirmed: '草稿已确认',
};

export function App(): ReactElement {
  const [dark, setDark] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [status, setStatus] = useState<DraftStatus>('empty');
  const sourceId = useId();
  const workbenchTitleId = useId();
  const policyTitleId = useId();
  const draftTitleId = useId();
  const pending = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pending.current !== null) window.clearTimeout(pending.current);
    };
  }, []);

  function generateDraft() {
    if (pending.current !== null) return;
    setStatus('generating');
    pending.current = window.setTimeout(() => {
      pending.current = null;
      setStatus('ready');
    }, 1200);
  }

  const hasDraft = status === 'ready' || status === 'confirmed';

  return (
    <main
      className="workbench"
      aria-labelledby={workbenchTitleId}
      data-theme={dark ? 'dark' : 'light'}
    >
      <div className="workspace">
        <header className="workspace-header">
          <div>
            <p className="overline">Agent 工作台 / 差旅</p>
            <h1 id={workbenchTitleId}>差旅制度核对</h1>
          </div>
          <ActionButton variant="secondary" aria-pressed={dark} onClick={() => setDark(!dark)}>
            深色主题
          </ActionButton>
        </header>

        <div className="workspace-columns">
          <section className="work-card" aria-labelledby={policyTitleId}>
            <header className="card-header">
              <h2 id={policyTitleId}>住宿标准</h2>
              <IconButton
                label="制度出处"
                aria-expanded={showSource}
                aria-controls={sourceId}
                onClick={() => setShowSource(!showSource)}
                icon={
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  >
                    <path d="M7 3h7l4 4v14H7zM14 3v5h4M10 12h5m-5 4h5" />
                  </svg>
                }
              />
            </header>
            <p className="policy-question">国内差旅每晚能报销多少？</p>
            <p className="quota">
              <strong>{policy.limit}</strong> 元 / 晚
            </p>
            <div className="policy-source" id={sourceId} hidden={!showSource}>
              <p>差旅与报销 · 第 {policy.version} 版</p>
              <p className="source-id">
                {policy.knowledgeBase} / <span>{policy.id}</span>
              </p>
              <blockquote>住宿每晚最高报销 {policy.limit} 元。</blockquote>
            </div>
          </section>

          <section className="work-card draft" aria-labelledby={draftTitleId}>
            <header className="card-header">
              <h2 id={draftTitleId}>通知草稿</h2>
              <span className="local-label">本地演示</span>
            </header>
            <div className="draft-body">
              {hasDraft ? (
                <p>
                  请按差旅制度第 {policy.version} 版报销，国内住宿每晚最高 {policy.limit} 元。
                </p>
              ) : (
                <p>依据当前制度生成一份住宿报销通知。</p>
              )}
            </div>
            <p className="status-text" role="status">
              {statusMessage[status]}
            </p>
            <div className="actions">
              <ActionButton busy={status === 'generating'} onClick={generateDraft}>
                生成草稿
              </ActionButton>
              <ActionButton
                variant="secondary"
                disabled={status !== 'ready'}
                onClick={() => setStatus('confirmed')}
              >
                确认草稿
              </ActionButton>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
