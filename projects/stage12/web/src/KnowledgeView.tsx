import { useEffect, useRef, useState } from 'react';
import { ApiError } from './api';
import type {
  Citation,
  KnowledgeAnswer,
  KnowledgeDocument,
  KnowledgePlan,
  KnowledgePlanRequest,
  createApi,
} from './api';
import { DocumentHeading, DocumentVersions, ImportDocument } from './KnowledgeDocuments';
import type { DocumentDraft } from './KnowledgeDocuments';
import { citationKey, KnowledgePlanView } from './KnowledgePlanView';
import { KnowledgeSource } from './KnowledgeSource';
import './knowledge.css';

const examples = [
  { label: '上海住宿上限', question: '上海住宿每晚上限是多少？' },
  { label: '深圳租车限额', question: '深圳租车每天限额是多少？' },
] as const;

type Operation = 'search' | 'import' | 'rollback' | 'plan';
type LoadingFailure = { operation: Operation; message: string };

function message(error: unknown) {
  return error instanceof ApiError ? error.message : '暂时无法连接工作台，请重试。';
}

function answerAmount(answer: string): string | undefined {
  const amounts = [...answer.matchAll(/(\d+(?:,\d{3})*(?:\.\d+)?)[ \u00a0]*元/g)];
  if (amounts.length !== 1) return;
  const amount = amounts[0];
  if (!amount?.[1]) return;
  const preceding = answer
    .slice(0, amount.index)
    .split(/[。；！？\n]/u)
    .at(-1);
  const following = answer.slice(amount.index + amount[0].length);
  const nightly = /每\s*晚/u.test(preceding ?? '') || /^[ \t]*[/／][ \t]*晚/u.test(following);
  return nightly ? `${amount[1]} 元 / 晚` : `${amount[1]} 元`;
}

export function KnowledgeView({
  api,
  workspaceId,
  submitting,
  submitRun,
  onDirtyChange,
}: {
  api: ReturnType<typeof createApi>;
  workspaceId: string;
  submitting: boolean;
  submitRun: (request: KnowledgePlanRequest) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [tab, setTab] = useState<'search' | 'documents'>('search');
  const [listing, setListing] = useState<{ documents: KnowledgeDocument[]; canWrite: boolean }>();
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [selectedDocument, selectDocument] = useState('');
  const [upload, setUpload] = useState<{ draft: DocumentDraft; existing?: KnowledgeDocument }>();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<KnowledgeAnswer>();
  const [citation, setCitation] = useState<Citation>();
  const [plan, setPlan] = useState<KnowledgePlan>();
  const [pendingRollback, setPendingRollback] = useState<number>();
  const [rolledBack, setRolledBack] = useState<number>();
  const [operation, setOperation] = useState<Operation>();
  const [failure, setFailure] = useState<LoadingFailure>();
  const active = useRef<AbortController | null>(null);
  const questionInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void api.listDocuments(workspaceId, controller.signal).then(
      (next) => setListing(next),
      (error: unknown) => {
        if (!controller.signal.aborted) setLoadError(message(error));
      },
    );
    return () => {
      controller.abort();
      active.current?.abort();
    };
  }, [api, attempt, workspaceId]);

  async function perform(type: Operation, action: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return false;
    const controller = new AbortController();
    active.current = controller;
    setOperation(type);
    setFailure(undefined);
    try {
      await action(controller.signal);
      return true;
    } catch (error) {
      if (!controller.signal.aborted) setFailure({ operation: type, message: message(error) });
      return false;
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setOperation(undefined);
    }
  }

  const busy = operation !== undefined || submitting;
  const docs = listing?.documents ?? [];
  const canWrite = listing?.canWrite === true;
  const document = docs.find(({ sourceId }) => sourceId === selectedDocument);

  function clearAnswer() {
    setAnswer(undefined);
    setCitation(undefined);
    setPlan(undefined);
  }

  function applyDocumentChange(next: KnowledgeDocument) {
    setListing((previous) => {
      if (!previous) return previous;
      return {
        canWrite: previous.canWrite,
        documents: previous.documents.some(({ sourceId }) => sourceId === next.sourceId)
          ? previous.documents.map((item) => (item.sourceId === next.sourceId ? next : item))
          : [...previous.documents, next],
      };
    });
    clearAnswer();
  }

  function beginImport(existing?: KnowledgeDocument) {
    setFailure(undefined);
    setRolledBack(undefined);
    setUpload({ draft: { title: existing?.title ?? '', text: '' }, existing });
  }

  function importDocument(draft: DocumentDraft) {
    void perform('import', async (signal) => {
      const document = await api.importDocument(workspaceId, draft.title, draft.text, signal);
      applyDocumentChange(document);
      setUpload(undefined);
      selectDocument('');
      setTab('documents');
    });
  }

  function rollback(version: number) {
    if (!document) return;
    void perform('rollback', async (signal) => {
      applyDocumentChange(
        await api.rollbackDocument(workspaceId, document.sourceId, version, signal),
      );
      setPendingRollback(undefined);
      setRolledBack(version);
    });
  }

  const query = question.trim();
  const validQuery = Boolean(query) && Array.from(query).length <= 300;

  function search() {
    if (!validQuery || busy) return;
    void perform('search', async (signal) => {
      clearAnswer();
      setAnswer(await api.searchKnowledge(workspaceId, query, signal));
    });
  }

  function changeQuestion(next: string) {
    setQuestion(next);
    clearAnswer();
    setFailure(undefined);
  }

  function fillExample(next: string) {
    changeQuestion(next);
    questionInput.current?.focus();
  }

  function previewPlan(title: string) {
    if (answer?.status !== 'answered' || !canWrite) return Promise.resolve(false);
    return perform('plan', async (signal) => {
      setPlan(
        await api.createKnowledgePlan(workspaceId, { answerId: answer.answerId, title }, signal),
      );
    });
  }

  if (upload) {
    return (
      <ImportDocument
        initial={upload.draft}
        existing={upload.existing}
        busy={operation === 'import'}
        error={failure?.operation === 'import' ? failure.message : undefined}
        onEdit={() => setFailure(undefined)}
        save={importDocument}
        back={() => {
          setFailure(undefined);
          setUpload(undefined);
        }}
        onDirtyChange={onDirtyChange}
      />
    );
  }

  if (plan) {
    return (
      <KnowledgePlanView
        plan={plan}
        busy={busy}
        submitting={submitting}
        error={failure?.operation === 'plan' ? failure.message : undefined}
        preview={previewPlan}
        submit={() => submitRun({ answerId: plan.answerId, title: plan.arguments.title })}
        back={() => {
          setFailure(undefined);
          setPlan(undefined);
        }}
        onDirtyChange={onDirtyChange}
      />
    );
  }

  const hasDocs = docs.length > 0;
  const showSearch = tab === 'search' && hasDocs;
  const citations = answer?.status === 'answered' ? answer.citations : [];
  const versions = [...new Set(citations.map(({ version }) => version))];
  const amount = answer?.status === 'answered' ? answerAmount(answer.answer) : undefined;

  return (
    <div className={`view knowledge-view${showSearch && citation ? ' knowledge-with-source' : ''}`}>
      <div className="knowledge-browser">
        <div>
          <h1>知识库</h1>
          <p className="muted">
            {tab === 'documents'
              ? canWrite
                ? '在当前工作区导入资料和管理有效版本。'
                : '查看当前工作区的有效版本。'
              : listing && !hasDocs
                ? '导入制度或手册，即可查询资料和引用。'
                : '查询制度原文，核对答案依据。'}
          </p>
        </div>
        <nav className="knowledge-tabs" aria-label="知识库导航">
          <button
            type="button"
            className="knowledge-quiet"
            aria-pressed={tab === 'search'}
            disabled={busy}
            onClick={() => setTab('search')}
          >
            问资料
          </button>
          <button
            type="button"
            className="knowledge-quiet"
            aria-pressed={tab === 'documents'}
            disabled={busy}
            onClick={() => setTab('documents')}
          >
            资料与版本
          </button>
        </nav>
        {listing && !canWrite && (
          <div className="knowledge-feedback" data-tone="neutral">
            <strong>只读权限</strong>
            <p>可检索与查看原文，导入、回滚与保存笔记需要写权限。</p>
          </div>
        )}
        {!listing &&
          (loadError ? (
            <div className="knowledge-feedback" data-tone="warning" role="alert">
              <strong>暂时无法加载资料</strong>
              <p>{loadError}</p>
              <button
                type="button"
                onClick={() => {
                  setLoadError('');
                  setAttempt(attempt + 1);
                }}
              >
                重试加载
              </button>
            </div>
          ) : (
            <p role="status">正在加载资料…</p>
          ))}
        {listing && !hasDocs && (
          <section className="panel knowledge-empty">
            <h2>还没有资料</h2>
            <p className="muted">导入纯文本或 Markdown 文件。</p>
            {canWrite && (
              <button type="button" className="primary" onClick={() => beginImport()}>
                导入第一份资料
              </button>
            )}
          </section>
        )}
        {showSearch && (
          <form
            className="knowledge-search"
            onSubmit={(event) => {
              event.preventDefault();
              search();
            }}
          >
            <input
              aria-label="查询问题"
              ref={questionInput}
              placeholder="输入要查询的问题"
              value={question}
              disabled={busy}
              onChange={(event) => changeQuestion(event.currentTarget.value)}
            />
            <button type="submit" className="primary" disabled={busy || !validQuery}>
              {operation === 'search' ? '检索中…' : '检索'}
            </button>
          </form>
        )}
        {showSearch && !answer && !failure && !operation && (
          <div className="knowledge-examples">
            <span className="muted">可以试问</span>
            {examples.map((example) => (
              <button
                className="knowledge-quiet"
                key={example.question}
                type="button"
                onClick={() => fillExample(example.question)}
              >
                {example.label}
              </button>
            ))}
          </div>
        )}
        {showSearch && Array.from(query).length > 300 && (
          <p role="alert">问题不得超过 300 个字符。</p>
        )}
        {showSearch && failure?.operation === 'search' && (
          <div className="knowledge-feedback" data-tone="warning" role="alert">
            <strong>检索暂时失败</strong>
            <p>{failure.message} 问句已保留，请重试检索。</p>
            <button type="button" onClick={search}>
              重试检索
            </button>
          </div>
        )}
        {showSearch && answer?.status === 'refused' && (
          <>
            <div className="knowledge-feedback" role="status">
              <strong>暂无可支持回答的资料</strong>
              <p>{answer.answer}</p>
            </div>
            <div className="actions">
              <button
                type="button"
                onClick={() =>
                  fillExample(
                    query === examples[0].question ? examples[1].question : examples[0].question,
                  )
                }
              >
                换个示例
              </button>
              {canWrite && (
                <button type="button" className="knowledge-quiet" onClick={() => beginImport()}>
                  导入资料
                </button>
              )}
            </div>
          </>
        )}
        {tab === 'documents' && hasDocs && (
          <>
            {pendingRollback !== undefined && document && (
              <div className="knowledge-feedback" data-tone="warning">
                <strong>
                  将「{document.title}」切换为 v{pendingRollback}？
                </strong>
                <p>
                  v{pendingRollback} 将成为有效版本，历史版本都会保留。之后的检索按 v
                  {pendingRollback} 返回结果。
                </p>
                {failure?.operation === 'rollback' && <p role="alert">{failure.message}</p>}
                <div className="actions">
                  <button
                    type="button"
                    className="primary"
                    disabled={busy}
                    onClick={() => rollback(pendingRollback)}
                  >
                    {busy ? '正在回滚…' : '确认回滚'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setPendingRollback(undefined);
                      setFailure(undefined);
                    }}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}
            {rolledBack !== undefined && (
              <div className="knowledge-feedback" data-tone="success" role="status">
                <strong>已回滚到 v{rolledBack}</strong>
                <p>之后的检索将使用 v{rolledBack}，历史版本仍保留在版本记录里。</p>
              </div>
            )}
            {pendingRollback === undefined && (
              <div className="actions">
                <button
                  type="button"
                  className="primary"
                  disabled={!canWrite || busy}
                  onClick={() => beginImport()}
                >
                  导入资料
                </button>
                {document && (
                  <button
                    type="button"
                    className="knowledge-quiet"
                    disabled={busy}
                    onClick={() => {
                      selectDocument('');
                      setRolledBack(undefined);
                    }}
                  >
                    返回资料
                  </button>
                )}
              </div>
            )}
            {document ? (
              <DocumentVersions
                api={api}
                workspaceId={workspaceId}
                document={document}
                canWrite={canWrite}
                busy={busy || pendingRollback !== undefined}
                requestRollback={(version) => {
                  setRolledBack(undefined);
                  setPendingRollback(version);
                }}
              />
            ) : (
              <div className="knowledge-documents">
                {docs.map((item) => (
                  <section className="panel knowledge-document" key={item.sourceId}>
                    <DocumentHeading document={item} />
                    <div className="actions">
                      <button type="button" onClick={() => selectDocument(item.sourceId)}>
                        查看版本<span className="sr-only"> {item.title}</span>
                      </button>
                      {canWrite && (
                        <button
                          type="button"
                          className="knowledge-quiet"
                          onClick={() => beginImport(item)}
                        >
                          导入新版本
                        </button>
                      )}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      {showSearch && answer?.status === 'answered' && (
        <div className={`knowledge-answer-grid${citation ? ' expanded' : ''}`}>
          <section className="panel knowledge-answer" aria-label="回答">
            <div className="heading">
              <h2>回答</h2>
              {versions.length > 0 && (
                <span className="badge" data-state="reference">
                  基于 {versions.map((version) => `v${version}`).join('、')}
                </span>
              )}
            </div>
            {amount && <p className="knowledge-answer-amount">{amount}</p>}
            <p className="knowledge-answer-text">{answer.answer}</p>
            <div className="knowledge-answer-citations">
              <small>引用</small>
              <ul>
                {citations.map((item) => (
                  <li key={citationKey(item)}>
                    <div>
                      <strong>{item.title}</strong>
                      <small>v{item.version}</small>
                    </div>
                    <button
                      type="button"
                      className="knowledge-tinted"
                      aria-expanded={citation === item}
                      aria-controls={citation === item ? 'knowledge-source' : undefined}
                      onClick={() => setCitation(citation === item ? undefined : item)}
                    >
                      {citation === item ? '收起原文' : '查看原文'}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <button
              type="button"
              className="primary"
              disabled={busy || !canWrite}
              onClick={() =>
                void previewPlan(
                  `${Array.from(answer.question.replace(/[？?]+$/, ''))
                    .slice(0, 76)
                    .join('')}笔记`,
                )
              }
            >
              {operation === 'plan' ? '正在生成计划…' : '生成笔记计划'}
            </button>
            {!canWrite && <small>当前为只读权限。可检索和查看原文。</small>}
            {failure?.operation === 'plan' && <p role="alert">{failure.message}</p>}
          </section>
          {citation && (
            <div className="knowledge-source-wrap" id="knowledge-source">
              <button
                className="mobile-only knowledge-back"
                type="button"
                onClick={() => setCitation(undefined)}
              >
                返回回答
              </button>
              <KnowledgeSource
                key={citationKey(citation)}
                api={api}
                workspaceId={workspaceId}
                sourceId={citation.sourceId}
                version={citation.version}
                title={citation.title}
                citation={citation}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
