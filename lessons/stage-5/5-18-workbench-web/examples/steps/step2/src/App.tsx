import { useEffect, useRef, useState } from 'react';
import type { FormEvent, RefObject } from 'react';
import { flushSync } from 'react-dom';
import { eventLabel } from './contracts';
import type { Citation, NodeState, ReportArgs, RunView, SourceState, Status } from './contracts';
import { useDraft } from './drafts';
import { useFocusAfter } from './focus';
import { draftKey } from './platform/draft-key';
import { approvalKey } from './run-store';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { useWorkbench } from './workbench';
import './styles.css';

type Workbench = ReturnType<typeof useWorkbench>;

const runLabels: Record<Status, string> = {
  idle: '待核对',
  running: '核对中',
  waiting_approval: '待人工确认',
  completed: '已完成',
  failed: '核对失败',
  cancelled: '已停止',
};

const nodeLabels: Record<NodeState, string> = {
  ready: '未开始',
  active: '进行中',
  done: '已完成',
  failed: '失败',
  skipped: '已跳过',
};

const clock = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** 有的按钮点完自己就消失了。等页面换好，把焦点交给接替它的控件，不然焦点会回到页面开头 */
function moveFocus(change: () => void, next: RefObject<HTMLElement | null>) {
  flushSync(change);
  next.current?.focus();
}

function Workflow({ nodes }: { nodes: RunView['nodes'] }) {
  return (
    <section className="workflow" aria-labelledby="workflow-title">
      <h2 id="workflow-title">核对流程</h2>
      <ol className="workflow-list">
        {nodes.map((node, index) => (
          <li key={node.id} className="workflow-node" data-state={node.state}>
            <span className="step-mark" aria-hidden="true">
              {node.state === 'done' ? '✓' : index + 1}
            </span>
            <div className="step-label">
              <span>{node.title}</span>
              <small>{nodeLabels[node.state]}</small>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

const isReport = (value: unknown): value is ReportArgs => {
  const report = value as Partial<ReportArgs> | null;
  return typeof report?.title === 'string' && typeof report.body === 'string';
};

function Approval({
  draftId,
  approval,
  decide,
}: {
  /** 草稿存在这个键下面，切走、回放、刷新之后还在 */
  draftId: string;
  approval: NonNullable<RunView['approval']>;
  decide: Workbench['decide'];
}) {
  const [draft, setDraft] = useDraft(draftId, approval.args, isReport);
  const [error, setError] = useState('');

  function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const args = { title: draft.title.trim(), body: draft.body.trim() };
    if (!args.title || Array.from(args.title).length > 100) {
      setError('报告标题需填写 1–100 字。');
      return;
    }
    if (!args.body || Array.from(args.body).length > 2000) {
      setError('报告正文需填写 1–2000 字。');
      return;
    }
    decide('approve', args);
  }

  return (
    <form className="approval" aria-labelledby="approval-title" onSubmit={approve}>
      <div className="approval-heading">
        <span className="approval-mark" aria-hidden="true">
          !
        </span>
        <div>
          <h2 id="approval-title">确认报告内容</h2>
          <p>核对原文后，可以修改下面的内容再生成报告。</p>
        </div>
      </div>
      <label htmlFor="report-title">报告标题</label>
      <input
        id="report-title"
        value={draft.title}
        onChange={(event) => setDraft({ ...draft, title: event.currentTarget.value })}
        required
      />
      <label htmlFor="report-body">报告正文</label>
      <textarea
        id="report-body"
        rows={5}
        value={draft.body}
        onChange={(event) => setDraft({ ...draft, body: event.currentTarget.value })}
        required
      />
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" className="primary-button">
          批准并生成
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() => decide('reject', approval.args)}
        >
          拒绝
        </button>
      </div>
    </form>
  );
}

function Timeline({
  events,
  eventCount,
  replay,
  enterReplay,
  enterButton,
}: Pick<Workbench, 'events' | 'eventCount' | 'replay'> & {
  enterReplay: () => void;
  enterButton: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <section className="timeline" aria-labelledby="timeline-title">
      <div className="section-heading">
        <h2 id="timeline-title">执行时间线</h2>
        {replay === null && eventCount > 0 && (
          <button
            type="button"
            className="secondary-button"
            ref={enterButton}
            onClick={enterReplay}
          >
            查看回放
          </button>
        )}
      </div>
      {events.length ? (
        <ol className="event-list">
          {events.map((event) => (
            <li className="event" key={event.seq}>
              <time dateTime={event.at}>{clock.format(new Date(event.at))}</time>
              <span className="event-dot" aria-hidden="true" data-type={event.type} />
              <span>{eventLabel(event)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="empty-copy">
          {replay === 0 ? '执行尚未开始。' : '开始核对后，这里会按顺序记录执行事件。'}
        </p>
      )}
    </section>
  );
}

function ReplayControls({
  position,
  count,
  setReplay,
  leaveReplay,
  slider,
}: {
  position: number;
  count: number;
  setReplay: Workbench['setReplay'];
  leaveReplay: () => void;
  slider: RefObject<HTMLInputElement | null>;
}) {
  const [playing, setPlaying] = useState(false);
  const advancing = playing && position < count;

  useEffect(() => {
    if (!advancing) return;
    const timer = window.setTimeout(() => setReplay(position + 1), 420);
    return () => window.clearTimeout(timer);
  }, [advancing, position, setReplay]);

  function seek(next: number) {
    setPlaying(false);
    setReplay(next);
  }

  function togglePlay() {
    if (advancing) {
      setPlaying(false);
    } else {
      if (position === count) setReplay(0);
      setPlaying(true);
    }
  }

  return (
    <section className="replay" aria-labelledby="replay-title">
      <div className="section-heading">
        <div>
          <h2 id="replay-title">历史回放</h2>
          <p className="replay-caption">只读 · 当前显示第 {position} 步的状态</p>
        </div>
        <button type="button" className="secondary-button" onClick={leaveReplay}>
          返回实时
        </button>
      </div>
      <div className="replay-controls">
        <button
          type="button"
          className="secondary-button"
          disabled={position === 0}
          onClick={() => seek(position - 1)}
        >
          上一步
        </button>
        <input
          type="range"
          ref={slider}
          aria-label="回放位置"
          aria-valuetext={`第 ${position} 步，共 ${count} 步`}
          min={0}
          max={count}
          value={position}
          onChange={(event) => seek(event.currentTarget.valueAsNumber)}
        />
        <button
          type="button"
          className="secondary-button"
          disabled={position === count}
          onClick={() => seek(position + 1)}
        >
          下一步
        </button>
        <button type="button" className="secondary-button" onClick={togglePlay}>
          {advancing ? '暂停回放' : '播放回放'}
        </button>
      </div>
    </section>
  );
}

function RunPanel({
  selected,
  view,
  events,
  eventCount,
  replay,
  setReplay,
  start,
  stop,
  decide,
  question,
  onQuestionChange,
  account,
  runId,
  runs,
  isLatest,
  missingRun,
  saved,
  selectRun,
}: Omit<Workbench, 'sessions' | 'selectSession' | 'source' | 'readSource' | 'gateway'> & {
  question: string;
  onQuestionChange: (question: string) => void;
}) {
  const canStop = view.status === 'running' || view.status === 'waiting_approval';
  const questionLength = Array.from(question.trim()).length;
  const validQuestion = questionLength > 0 && questionLength <= 240;
  const outcome = useRef<HTMLHeadingElement | HTMLParagraphElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const enterButton = useRef<HTMLButtonElement>(null);
  useFocusAfter(view.approval?.callId ?? null, replay !== null, [outcome, status]);

  return (
    <main className="run-panel" id="workspace" tabIndex={-1}>
      <div className="run-heading">
        <h1>{selected.title}</h1>
        <span
          className="run-status"
          role="status"
          data-state={view.status}
          ref={status}
          tabIndex={-1}
        >
          {runLabels[view.status]}
        </span>
      </div>
      {missingRun && (
        <p className="run-notice" role="status">
          链接里的核对记录不在这个浏览器里，下面是最近一次。
        </p>
      )}
      {saved === false && (
        <p className="run-notice" role="status">
          浏览器没有存下核对记录，刷新后会丢失。
        </p>
      )}
      {!isLatest && replay === null && (
        <div className="run-notice past-run" role="status">
          <span>正在看以前的一次核对。</span>
          <button
            type="button"
            className="secondary-button"
            onClick={() => moveFocus(() => selectRun(runs.at(-1)!.id), status)}
          >
            回到最近一次
          </button>
        </div>
      )}
      {replay !== null && (
        <ReplayControls
          position={replay}
          count={eventCount}
          setReplay={setReplay}
          leaveReplay={() => moveFocus(() => setReplay(null), enterButton)}
          slider={slider}
        />
      )}
      <ErrorBoundary label="核对流程">
        <Workflow nodes={view.nodes} />
      </ErrorBoundary>
      {replay === null && (isLatest || canStop) && (
        <form
          className="question-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canStop && validQuestion) void start(question.trim());
          }}
        >
          <label htmlFor="question">核对问题</label>
          <textarea
            id="question"
            rows={2}
            value={question}
            onChange={(event) => onQuestionChange(event.currentTarget.value)}
            disabled={canStop}
            aria-invalid={questionLength > 240}
            aria-describedby={questionLength > 240 ? 'question-error' : undefined}
            required
          />
          {questionLength > 240 && (
            <p id="question-error" className="run-notice" role="alert">
              核对问题最多 240 个字符。
            </p>
          )}
          <div className="actions">
            {canStop ? (
              <button
                type="button"
                className="secondary-button"
                onClick={(event) => {
                  event.preventDefault();
                  stop();
                }}
              >
                停止核对
              </button>
            ) : (
              <button type="submit" className="primary-button" disabled={!validQuestion}>
                {view.status === 'failed' ? '重试核对' : '开始核对'}
              </button>
            )}
          </div>
        </form>
      )}
      {view.issue && (
        <p
          className="run-notice"
          role={view.status === 'failed' ? 'alert' : 'status'}
          ref={outcome}
          tabIndex={-1}
        >
          {view.issue}
        </p>
      )}
      {view.answer && (
        <section className="answer" aria-labelledby="answer-title">
          <div className="section-heading">
            <h2 id="answer-title">知识库答复</h2>
            {view.citations.length > 0 && (
              <a className="evidence-link" href="#evidence">
                {view.citations.length} 条引用
              </a>
            )}
          </div>
          <p className="long-text">{view.answer}</p>
        </section>
      )}
      {view.status === 'waiting_approval' && view.approval && replay === null && (
        <Approval
          key={view.approval.callId}
          draftId={approvalKey(account, runId ?? '', view.approval.callId)}
          approval={view.approval}
          decide={decide}
        />
      )}
      {replay !== null && view.approval && (
        <article className="approval" aria-labelledby="replayed-approval">
          <h2 id="replayed-approval">当时的审批参数</h2>
          <h3>{view.approval.args.title}</h3>
          <p className="long-text">{view.approval.args.body}</p>
        </article>
      )}
      {view.report && <Report report={view.report} heading={outcome} />}
      <ErrorBoundary label="执行时间线">
        <Timeline
          events={events}
          eventCount={eventCount}
          replay={replay}
          enterReplay={() => moveFocus(() => setReplay(eventCount), slider)}
          enterButton={enterButton}
        />
      </ErrorBoundary>
      {runs.length > 1 && <RunHistory runs={runs} runId={runId} selectRun={selectRun} />}
    </main>
  );
}

function RunHistory({ runs, runId, selectRun }: Pick<Workbench, 'runs' | 'runId' | 'selectRun'>) {
  return (
    <section className="history" aria-labelledby="history-title">
      <h2 id="history-title">核对记录</h2>
      <ol className="history-list">
        {runs.toReversed().map((run) => (
          <li key={run.id}>
            <button
              type="button"
              className="history-button"
              aria-current={run.id === runId ? 'true' : undefined}
              onClick={() => selectRun(run.id)}
            >
              <time dateTime={run.at}>{clock.format(new Date(run.at))}</time>
              <span className="history-question">{run.question}</span>
              <span className="history-status">{runLabels[run.status]}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Report({
  report,
  heading,
}: {
  report: ReportArgs;
  heading: RefObject<HTMLHeadingElement | HTMLParagraphElement | null>;
}) {
  return (
    <article className="report" aria-labelledby="report-title-heading">
      <h2 id="report-title-heading" ref={heading} tabIndex={-1}>
        已生成报告
      </h2>
      <h3>{report.title}</h3>
      <p className="long-text">{report.body}</p>
    </article>
  );
}

function SourceDocument({ source }: { source: SourceState }) {
  if (source.status === 'idle') return null;
  if (source.status === 'loading') return <p role="status">正在读取对应版本的原文…</p>;
  if (source.status === 'error') return <p role="alert">{source.issue}</p>;
  return (
    <div className="source-document">
      <h3>已核验的原文片段</h3>
      <p className="long-text">{source.excerpt}</p>
      <details>
        <summary>展开该版本全文</summary>
        <p className="long-text">{source.markdown}</p>
      </details>
    </div>
  );
}

function isSameCitation(left: Citation | null, right: Citation) {
  return (
    left?.kbId === right.kbId &&
    left.doc_id === right.doc_id &&
    left.version === right.version &&
    left.start === right.start &&
    left.end === right.end
  );
}

function EvidencePanel({
  selected,
  view,
  source,
  readSource,
  replay,
}: Pick<Workbench, 'selected' | 'view' | 'source' | 'readSource' | 'replay'>) {
  return (
    <aside className="evidence" id="evidence" aria-labelledby="evidence-title" tabIndex={-1}>
      <h2 id="evidence-title">证据与原文</h2>
      <dl className="evidence-meta">
        <div>
          <dt>知识库</dt>
          <dd>
            <code>{selected.kbId}</code>
          </dd>
        </div>
        <div>
          <dt>引用</dt>
          <dd>{view.citations.length} 条</dd>
        </div>
      </dl>
      {view.citations.length === 0 && (
        <div className="evidence-empty">
          <span className="file-mark" aria-hidden="true" />
          <p>暂无引用</p>
          <p className="empty-copy">收到知识库答复后，可在这里核验引用所指向的文档版本。</p>
        </div>
      )}
      {view.citations.length > 0 && (
        <ol className="citation-list">
          {view.citations.map((citation, index) => {
            const selectedSource = replay === null && isSameCitation(source.citation, citation);
            return (
              <li className="citation" key={index}>
                <div className="citation-title">
                  <h3>{citation.title}</h3>
                  <span>第 {citation.version} 版</span>
                </div>
                <p className="document-id">
                  <code>{citation.doc_id}</code>
                </p>
                <blockquote className="long-text">{citation.quote}</blockquote>
                {replay === null && (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={selectedSource && source.status === 'loading'}
                    onClick={() => void readSource(citation)}
                  >
                    查看原文
                  </button>
                )}
                {selectedSource && <SourceDocument source={source} />}
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}

export function App() {
  const workbench = useWorkbench();
  const { sessions, selected, gateway } = workbench;
  const [question, setQuestion] = useDraft(
    draftKey(workbench.account, 'chat', selected.id),
    selected.question,
    (value): value is string => typeof value === 'string',
  );

  return (
    <>
      <a href="#workspace" className="skip-link">
        跳到核对区
      </a>
      <header className="topbar">
        <div className="product">
          <span className="product-mark" aria-hidden="true">
            <span />
          </span>
          <strong>Agent 工作台</strong>
          <span className="product-area">政策核对</span>
        </div>
        <span className="gateway" data-mode={gateway}>
          {gateway === 'demo' ? '本地演示' : '课内服务 · 4.20 HTTP'}
        </span>
      </header>
      <div className="workspace">
        <nav className="sessions" aria-labelledby="sessions-title">
          <h2 id="sessions-title">会话</h2>
          <ul className="session-list">
            {sessions.map((session) => (
              <li key={session.id}>
                <button
                  type="button"
                  className="session-button"
                  aria-label={session.title}
                  aria-describedby={`session-question-${session.id}`}
                  aria-pressed={selected.id === session.id}
                  onClick={() => workbench.selectSession(session.id)}
                >
                  <span className="session-mark" aria-hidden="true" />
                  <span>
                    <strong>{session.title}</strong>
                    <small id={`session-question-${session.id}`}>{session.question}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <RunPanel
          key={selected.id}
          {...workbench}
          question={question}
          onQuestionChange={setQuestion}
        />
        <ErrorBoundary key={`evidence:${selected.id}`} label="证据与原文">
          <EvidencePanel {...workbench} />
        </ErrorBoundary>
      </div>
    </>
  );
}
