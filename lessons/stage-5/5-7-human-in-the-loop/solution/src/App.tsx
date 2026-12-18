import { useRef, useState, useSyncExternalStore } from 'react';
import type { ApprovalKey, Decision, Note, Review } from './contracts.ts';
import { createAgent, evidence, runs, type LocalAgent } from './localAgent.ts';
import { buildApproval, readReview, submitOnce } from './review.ts';
import './styles.css';

const phaseLabels: Record<Review['status'], string> = {
  waiting_approval: '等待确认',
  running: '执行中',
  completed: '已完成',
  cancelled: '已取消',
};

type DraftState = { note: Note; editing: boolean };
type Feedback = { type: 'error' | 'notice'; message: string };

function approvalKey(key: ApprovalKey) {
  return JSON.stringify([key.run_id, key.call_id]);
}

export function App({ demoAgent }: { demoAgent?: LocalAgent } = {}) {
  const [agent] = useState(() => demoAgent ?? createAgent());
  const events = useSyncExternalStore(agent.subscribe, agent.getSnapshot);
  const [runId, setRunId] = useState(runs[0]!.id);
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({});
  const [sending, setSending] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<Record<string, Feedback | undefined>>({});
  const [remoteChanges, setRemoteChanges] = useState<Record<string, boolean>>({});
  const pending = useRef(new Set<string>());
  const review = readReview(runId, events);
  const run = runs.find((item) => item.id === runId)!;

  function show(key: string, entry?: Feedback) {
    setFeedback((current) => ({ ...current, [key]: entry }));
  }

  // #region submit
  async function submit(review: Review, draft: Note, decision: Decision) {
    const key = approvalKey(review.key);
    const prepared = buildApproval(decision, draft);
    if ('error' in prepared) {
      show(key, { type: 'error', message: prepared.error });
      return;
    }
    await submitOnce(pending.current, key, async () => {
      show(key);
      setSending((current) => ({ ...current, [key]: true }));
      try {
        const reply = await agent.approve(review.key, prepared.body);
        setRemoteChanges((current) => ({ ...current, [key]: false }));
        if (reply.status !== 200) show(key, { type: 'error', message: errorMessage[reply.code] });
      } catch {
        show(key, { type: 'error', message: '未收到审批响应。请先同步状态，再决定是否重试。' });
      } finally {
        setSending((current) => ({ ...current, [key]: false }));
      }
    });
  }
  // #endregion submit

  function updateDraft(key: string, value: DraftState) {
    setDrafts((current) => ({ ...current, [key]: value }));
    show(key);
  }

  const key = review ? approvalKey(review.key) : '';
  const draft = review ? (drafts[key] ?? { note: review.original, editing: false }) : undefined;
  const entry = feedback[key];
  const phase = review?.status;
  const waiting = phase === 'waiting_approval';
  const editing = waiting && !!draft?.editing;
  const busy = !!sending[key];
  const remoteChanged = !!remoteChanges[key];
  const savedEvent = events.find(
    (event) => event.run_id === runId && event.type === 'tool.completed',
  );
  const noteId = savedEvent?.type === 'tool.completed' ? savedEvent.data.result.note_id : undefined;
  const saved = noteId ? agent.getNote(noteId) : undefined;

  return (
    <div className="workbench">
      <header className="masthead">
        <span className="mark" aria-hidden="true">
          ▤
        </span>
        <h1>差旅制度核对</h1>
        <span className="environment">本地演示</span>
      </header>
      <div className="layout">
        <nav aria-label="审核任务" className="queue">
          <h2>审核队列</h2>
          <ul>
            {runs.map((item) => {
              const status = readReview(item.id, events)?.status;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={item.id === runId ? 'true' : undefined}
                    onClick={() => setRunId(item.id)}
                  >
                    <strong>{item.label}</strong>
                    <small>{status ? phaseLabels[status] : '等待事件'}</small>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <main>
          <div className="run-heading">
            <div>
              <div className="run-id">{runId}</div>
              <h2>{run.label}</h2>
            </div>
            <span className="phase" role="status" data-phase={phase}>
              {busy && waiting ? '正在提交' : phase ? phaseLabels[phase] : '等待事件'}
            </span>
          </div>
          <div className="review-grid">
            <section className="card" aria-labelledby="review-title">
              <div className="card-heading">
                <h3 id="review-title">笔记审核</h3>
                <code>save_note</code>
              </div>
              {review && draft ? (
                <>
                  <details className="original">
                    <summary>查看原始参数</summary>
                    <strong>{review.original.title}</strong>
                    <p>{review.original.content}</p>
                  </details>
                  {waiting ? (
                    <>
                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          if (!editing && !busy) void submit(review, draft.note, 'approve');
                        }}
                      >
                        <label>
                          笔记标题
                          <input
                            value={draft.note.title}
                            readOnly={!editing}
                            onChange={(event) =>
                              updateDraft(key, {
                                ...draft,
                                note: { ...draft.note, title: event.target.value },
                              })
                            }
                          />
                        </label>
                        <label>
                          笔记正文
                          <textarea
                            rows={5}
                            value={draft.note.content}
                            readOnly={!editing}
                            onChange={(event) =>
                              updateDraft(key, {
                                ...draft,
                                note: { ...draft.note, content: event.target.value },
                              })
                            }
                          />
                        </label>
                        <p className="hint">
                          {editing
                            ? '编辑权已交给审核人。交还后可以提交当前草稿。'
                            : '确认后，Agent 将用当前参数保存笔记。'}
                        </p>
                        <div className="actions">
                          <button
                            className={editing ? 'primary' : ''}
                            type="button"
                            disabled={busy}
                            onClick={() => updateDraft(key, { ...draft, editing: !editing })}
                          >
                            {editing ? '交还审批' : '接管编辑'}
                          </button>
                          <button
                            type="button"
                            disabled={busy || editing}
                            onClick={() => void submit(review, draft.note, 'reject')}
                          >
                            拒绝保存
                          </button>
                          <button className="primary" type="submit" disabled={busy || editing}>
                            确认并继续
                          </button>
                        </div>
                      </form>
                    </>
                  ) : (
                    <div className="outcome">
                      <p>
                        {phase === 'cancelled'
                          ? '该任务已取消，审批已过期。'
                          : review.decision === 'reject'
                            ? '审批结果：拒绝保存。'
                            : '审批结果：同意保存。'}
                      </p>
                      {review.decision === 'approve' && review.final && (
                        <div className="saved-params">
                          <strong>{(saved ?? review.final).title}</strong>
                          <p>{(saved ?? review.final).content}</p>
                        </div>
                      )}
                      {noteId && <code>{noteId}</code>}
                    </div>
                  )}
                  {entry && (entry.type === 'error' || waiting) && (
                    <p className="feedback" role={entry.type === 'error' ? 'alert' : 'status'}>
                      {entry.message}
                    </p>
                  )}
                  <details className="simulation">
                    <summary>模拟并发与过期</summary>
                    <div className="actions">
                      <button
                        type="button"
                        disabled={!waiting || busy || remoteChanged}
                        onClick={() => {
                          agent.otherReviewerReject(review.key);
                          setRemoteChanges((current) => ({ ...current, [key]: true }));
                          show(key, {
                            type: 'notice',
                            message: '另一位审核人已拒绝，当前窗口还未同步。',
                          });
                        }}
                      >
                        另一位审核人拒绝
                      </button>
                      <button
                        type="button"
                        disabled={!waiting || busy || remoteChanged}
                        onClick={() => {
                          agent.expire(review.key);
                          setRemoteChanges((current) => ({ ...current, [key]: true }));
                          show(key, {
                            type: 'notice',
                            message: '任务已在另一窗口取消，当前窗口还未同步。',
                          });
                        }}
                      >
                        另一窗口取消任务
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          agent.sync();
                          setRemoteChanges({});
                          show(key);
                        }}
                      >
                        同步状态
                      </button>
                    </div>
                  </details>
                </>
              ) : (
                <p>还没有收到此任务的审批事件。</p>
              )}
            </section>
            <aside className="support">
              <section className="card" aria-labelledby="evidence-title">
                <div className="card-heading">
                  <h3 id="evidence-title">制度依据</h3>
                  <span className="version">第 {evidence.version} 版</span>
                </div>
                <strong>{evidence.section}</strong>
                <blockquote>{evidence.quote}</blockquote>
                <code>
                  {evidence.kbId} / {evidence.docId}
                </code>
              </section>
              <section className="card" aria-labelledby="events-title">
                <h3 id="events-title">任务事件</h3>
                <ol className="event-list">
                  {events
                    .filter((event) => event.run_id === runId)
                    .map((event) => (
                      <li key={event.seq}>
                        <span className="event-seq">{event.seq}</span>
                        <code>{event.type}</code>
                      </li>
                    ))}
                </ol>
              </section>
            </aside>
          </div>
        </main>
      </div>
    </div>
  );
}

const errorMessage = {
  approval_conflict: '审批冲突（409）。另一位审核人已经作出不同的决定。',
  run_not_waiting_approval: '审批已过期（409）。该任务已不在等待确认。',
  invalid_tool_arguments: '参数未通过服务校验（422）。修改后可以重新提交。',
  not_found: '没有找到任务或工具调用（404）。',
};
