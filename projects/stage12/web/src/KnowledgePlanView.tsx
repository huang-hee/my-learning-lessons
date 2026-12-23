import { useState } from 'react';
import type { Citation, KnowledgePlan } from './api';
import { useDirtyReport } from './useDirtyReport';

export function citationKey(citation: Citation): string {
  return JSON.stringify([
    citation.sourceId,
    citation.version,
    citation.chunkId,
    citation.start,
    citation.end,
  ]);
}

export function PlanCitations({
  citations,
  open,
}: {
  citations: Citation[];
  open?: (citation: Citation) => void;
}) {
  return (
    <ul className="knowledge-plan-citations" aria-label="笔记引用">
      {citations.map((citation) => (
        <li key={citationKey(citation)}>
          {open ? (
            <button type="button" className="knowledge-quiet" onClick={() => open(citation)}>
              {citation.title}
              <span className="sr-only"> · 查看原文</span>
            </button>
          ) : (
            <span>{citation.title}</span>
          )}
          <span className="badge" data-state="reference">
            v{citation.version}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function PlanContent({ content }: { content: string }) {
  const detailStart = content.indexOf('\n\n');
  if (detailStart < 0) return <p className="note-content">{content}</p>;
  return (
    <>
      <p className="note-content">{content.slice(0, detailStart)}</p>
      <details className="knowledge-plan-details">
        <summary>查看完整写入内容</summary>
        <p className="note-content">{content}</p>
      </details>
    </>
  );
}

export function KnowledgePlanView({
  plan,
  busy,
  submitting,
  error,
  preview,
  submit,
  back,
  onDirtyChange,
}: {
  plan: KnowledgePlan;
  busy: boolean;
  submitting: boolean;
  error?: string;
  preview: (title: string) => Promise<boolean>;
  submit: () => void;
  back: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [mode, setMode] = useState<'plan' | 'edit' | 'preview'>('plan');
  const [draft, setDraft] = useState(plan.arguments.title);
  const title = draft.trim();
  useDirtyReport(mode === 'edit' && draft !== plan.arguments.title, onDirtyChange);
  if (submitting) {
    return (
      <div className="view">
        <div className="heading">
          <h1>保存核对笔记</h1>
          <span className="badge">提交中</span>
        </div>
        <section className="panel knowledge-plan" role="status">
          <strong>正在提交审批</strong>
          <p>正在创建运行并请求审批。</p>
        </section>
      </div>
    );
  }
  return (
    <div className="view knowledge-view">
      <button className="knowledge-back" type="button" disabled={busy} onClick={back}>
        返回回答
      </button>
      <div>
        <h1>{mode === 'preview' ? '预览笔记计划' : '保存笔记计划'}</h1>
        <p className="muted">
          {mode === 'edit' ? '编辑标题后预览计划。' : '提交审批后，批准时才写入笔记。'}
        </p>
      </div>
      <form
        className="panel knowledge-plan"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !title || Array.from(title).length > 80) return;
          if (mode === 'preview') submit();
          else if (mode === 'edit') {
            void preview(title).then((success) => {
              if (success) setMode('preview');
            });
          } else {
            setMode('preview');
          }
        }}
      >
        {mode === 'edit' ? (
          <>
            <label htmlFor="knowledge-note-title">笔记标题</label>
            <input
              id="knowledge-note-title"
              value={draft}
              disabled={busy}
              onChange={(event) => setDraft(event.currentTarget.value)}
            />
          </>
        ) : (
          <>
            <small>笔记标题</small>
            <h2>{plan.arguments.title}</h2>
          </>
        )}
        <PlanContent content={plan.arguments.content} />
        <PlanCitations citations={plan.citations} />
        {mode === 'edit' && Array.from(title).length > 80 && (
          <p role="alert">笔记标题不得超过 80 个字符。</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button
            type="submit"
            className="primary"
            disabled={busy || !title || Array.from(title).length > 80}
          >
            {busy ? '正在重建计划…' : mode === 'preview' ? '提交审批' : '预览计划'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDraft(plan.arguments.title);
              setMode(mode === 'edit' ? 'plan' : 'edit');
            }}
          >
            {mode === 'edit' ? '取消编辑' : '编辑标题'}
          </button>
        </div>
      </form>
    </div>
  );
}
