import { useState } from 'react';
import type { Stage12RunStatus } from '@mll/contracts';
import type { ApprovalDecision, Citation, Run, createApi } from './api';
import { citationKey, PlanCitations, PlanContent } from './KnowledgePlanView';
import { KnowledgeSource } from './KnowledgeSource';
import { RunSnapshot } from './RunSnapshot';
import type { RunEvent, TimelineApproval, TimelineReference } from './timeline';
import { displayInput, projectRun } from './timeline';
import fileIcon from './assets/file.svg';
import sourceIcon from './assets/source.svg';
import neutralDot from './assets/event-neutral.svg';
import warningDot from './assets/event-warning.svg';
import completedDot from './assets/event-completed.svg';

export const statusLabel: Record<Stage12RunStatus, string> = {
  queued: '已受理',
  running: '运行中',
  waiting_approval: '待审批',
  completed: '已完成',
  failed: '运行失败',
  cancelled: '已取消',
};

const approvalLabel: Record<TimelineApproval['status'], string> = {
  pending: '等待人工审批',
  approved: '已批准保存笔记',
  rejected: '已拒绝保存笔记',
  interrupted: '审批已中断',
};

const eventLabel: Record<string, string> = {
  'run.started': '运行已受理',
  'tool.requested': '请求使用工具',
  'tool.approval_required': '请求人工审批',
  'tool.approval_resolved': '审批已处理',
  'tool.completed': '工具执行完成',
  'tool.failed': '工具执行失败',
  'message.delta': '生成回复',
  'message.completed': '回复已生成',
  'run.completed': '运行完成',
  'run.failed': '运行因错误结束',
  'run.cancelled': '运行已取消',
};

export const time = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '—' : time.format(date);
}

function eventField(event: RunEvent, field: string): unknown {
  return event.data !== null && typeof event.data === 'object'
    ? (event.data as Record<string, unknown>)[field]
    : undefined;
}

function eventTitle(event: RunEvent, approvals: TimelineApproval[]) {
  const approval = approvals.find((item) => item.resolvedSeq === event.seq);
  if (approval) return approvalLabel[approval.status];
  if (event.eventType === 'tool.failed') {
    const error = eventField(event, 'error');
    if (
      error !== null &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'tool_rejected'
    ) {
      return '未执行 · 已拒绝';
    }
  }
  if (event.eventType === 'tool.requested' && eventField(event, 'name') === 'save_note') {
    return '工具请求：保存核对笔记';
  }
  return eventLabel[event.eventType] ?? event.eventType;
}

type EventGroup = { first: RunEvent; last: RunEvent; messageId?: string };

function groupEvents(events: RunEvent[]): EventGroup[] {
  const groups: EventGroup[] = [];
  for (const event of events) {
    const id = event.eventType === 'message.delta' ? eventField(event, 'message_id') : undefined;
    const messageId = typeof id === 'string' ? id : undefined;
    const previous = groups.at(-1);
    if (previous && messageId !== undefined && messageId === previous.messageId) {
      previous.last = event;
    } else {
      groups.push({ first: event, last: event, messageId });
    }
  }
  return groups;
}

function Timeline({
  groups,
  approvals,
  replay,
  locate,
  pending = false,
}: {
  groups: EventGroup[];
  approvals: TimelineApproval[];
  replay?: number;
  locate?: (seq: number) => void;
  pending?: boolean;
}) {
  return (
    <section className="timeline panel" aria-labelledby="timeline-heading">
      <h2 id="timeline-heading">{locate ? '已归档事件' : '运行时间线'}</h2>
      {groups.length === 0 ? (
        <p className="muted">等待运行事件…</p>
      ) : (
        <ol className="event-list">
          {groups.map(({ first: event, last }) => {
            const count = last.seq - event.seq + 1;
            const label = eventTitle(event, approvals);
            const waiting = pending && event.eventType === 'tool.approval_required';
            const icon = waiting
              ? warningDot
              : event.eventType === 'run.completed'
                ? completedDot
                : neutralDot;
            const selected = replay !== undefined && replay >= event.seq && replay <= last.seq;
            const body = (
              <>
                <span className="event-seq">{String(event.seq).padStart(2, '0')}</span>
                <time dateTime={event.occurredAt}>{formatTime(event.occurredAt)}</time>
                <img alt="" src={icon} />
                <span>
                  {label}
                  {count > 1 && <small className="event-count">（{count} 个片段）</small>}
                </span>
              </>
            );
            return (
              <li key={event.seq} data-event={event.eventType} data-waiting={waiting || undefined}>
                {locate ? (
                  <button
                    type="button"
                    className="event-row event-button"
                    aria-current={selected ? 'step' : undefined}
                    onClick={() => locate(last.seq)}
                  >
                    {body}
                  </button>
                ) : (
                  <div className="event-row">{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function approvalText(approval: TimelineApproval) {
  const { title, content } = approval.arguments;
  return {
    title: typeof title === 'string' ? title : approval.name,
    content: typeof content === 'string' ? content : JSON.stringify(approval.arguments, null, 2),
  };
}

const moneyUnit = /\d+(?:[.,]\d+)*[ \u00a0]*元(?:[ \u00a0]*[/／][ \u00a0]*晚)?/u;
const moneyParts = new RegExp(`(${moneyUnit.source})`, 'u');

function noteParts(content: string) {
  return content.split(moneyParts).map((part, index) =>
    moneyUnit.test(part) ? (
      <span className="money-unit" key={index}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

function Note({
  approval,
  quoted,
  paper = false,
  showTitle = true,
}: {
  approval: TimelineApproval;
  quoted: boolean;
  paper?: boolean;
  showTitle?: boolean;
}) {
  const { title, content } = approvalText(approval);
  const citationStart = quoted ? content.search(/\n(?=依据[：:])/u) : -1;
  const body = citationStart < 0 ? content : content.slice(0, citationStart);
  const summary = paper ? body.replace(/，(?=超出\s*\d+\s*元)/u, '，\n') : body;
  return (
    <div className={paper ? 'note-paper' : 'note-data'}>
      {showTitle && (
        <p className="muted">
          {paper ? '笔记标题 ' : '标题：'}
          {title}
        </p>
      )}
      <p className="note-content">{noteParts(summary)}</p>
      {!showTitle && citationStart >= 0 && (
        <p className="note-content mobile-note-source">
          {noteParts(content.slice(citationStart + 1))}
        </p>
      )}
    </div>
  );
}

type Amount = { label: string; amount: string };

function fees(approval: TimelineApproval | undefined): Amount[] {
  if (!approval) return [];
  const values = approvalText(approval).content.match(
    /住宿\s*(\d+)\s*元\/晚，上限\s*(\d+)\s*元\/晚，超出\s*(\d+)\s*元/,
  );
  const [, nightly, limit, excess] = values ?? [];
  return nightly !== undefined && limit !== undefined && excess !== undefined
    ? [
        { label: '每晚住宿', amount: nightly },
        { label: '制度上限', amount: limit },
        { label: '超出金额', amount: excess },
      ]
    : [];
}

function CitationButton({ show }: { show: () => void }) {
  return (
    <button type="button" onClick={show}>
      <img alt="" src={sourceIcon} />
      查看示例原文
    </button>
  );
}

function Evidence({
  references,
  amounts,
  show,
}: {
  references: TimelineReference[];
  amounts: Amount[];
  show: () => void;
}) {
  const reference = references[0];
  return (
    <aside className="evidence panel" aria-label="金额与制度">
      <h2>金额核对</h2>
      {amounts.length > 0 && (
        <dl className="amounts">
          {amounts.map(({ label, amount }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {amount} <small>元</small>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {reference && (
        <>
          <strong className="evidence-citation">{reference.title}</strong>
          <small>示例资料</small>
          <CitationButton show={show} />
        </>
      )}
    </aside>
  );
}

function Sources({ references, back }: { references: TimelineReference[]; back: () => void }) {
  return (
    <div className="view">
      <h1>引用原文</h1>
      {references.map((reference) => {
        const demo = reference.title.includes('差旅管理办法') && reference.excerpt.includes('650');
        return (
          <section className="panel" key={reference.id}>
            <h2>{demo ? '《差旅管理办法》' : reference.title}</h2>
            {demo && <p className="muted">第 4.2 条 · 住宿标准（示例资料）</p>}
            <blockquote>{demo ? '“住宿每晚最高报销 650 元。”' : reference.excerpt}</blockquote>
            {demo && <p className="muted">本条出处来自本次笔记使用的课程示例资料。</p>}
          </section>
        );
      })}
      <div className="actions full-mobile">
        <button type="button" onClick={back}>
          返回运行
        </button>
      </div>
    </div>
  );
}

export function RunView({
  run,
  title,
  events,
  busy,
  decide,
  cancel,
  retry,
  compose,
  viewProject,
  knowledge,
}: {
  run: Run;
  title: string;
  events: RunEvent[];
  busy: boolean;
  decide: (id: string, decision: ApprovalDecision) => void;
  cancel: () => void;
  retry: () => void;
  compose: (edit?: boolean) => void;
  viewProject?: (projectId: string) => void;
  knowledge?: { api: ReturnType<typeof createApi>; workspaceId: string; back: () => void };
}) {
  const [page, setPage] = useState<'live' | 'replay' | 'approval' | 'references'>('live');
  const [returnTo, setReturnTo] = useState<'live' | 'replay'>('live');
  const [replaySeq, setReplaySeq] = useState<number>();
  const [knowledgeCitation, setKnowledgeCitation] = useState<Citation>();
  const live = projectRun(run, events);
  const timeline =
    replaySeq === undefined
      ? live
      : projectRun(
          { ...run, status: 'queued', lastSeq: 0 },
          events.filter((event) => event.seq <= replaySeq),
        );
  const approval = live.approvals.at(-1);
  const historicalApproval = timeline.approvals.at(-1);
  const trust =
    page === 'references' && returnTo === 'replay' ? timeline.references : live.references;
  const groups = groupEvents(live.events);
  const selected = live.events.find((event) => event.seq === replaySeq);
  const selectedGroup =
    selected &&
    groups.find(({ first, last }) => selected.seq >= first.seq && selected.seq <= last.seq);

  function showReferences(from: 'live' | 'replay') {
    setReturnTo(from);
    setPage('references');
  }

  const plan = run.knowledgePlan;
  const agentSnapshot = run.agentSnapshot;
  const projectLink = agentSnapshot && viewProject && (
    <button type="button" disabled={busy} onClick={() => viewProject(agentSnapshot.projectId)}>
      查看当前项目
    </button>
  );
  if (knowledgeCitation && knowledge) {
    return (
      <div className="view knowledge-view">
        <div>
          <small className="muted">{title}</small>
          <h1>引用原文</h1>
          <p className="muted">核对这条笔记所引用的原文版本。</p>
        </div>
        <button
          className="knowledge-back"
          type="button"
          onClick={() => setKnowledgeCitation(undefined)}
        >
          {page === 'replay'
            ? '返回运行回放'
            : page === 'approval'
              ? '返回审批记录'
              : live.status === 'waiting_approval'
                ? '返回审批'
                : '返回运行'}
        </button>
        <KnowledgeSource
          key={citationKey(knowledgeCitation)}
          api={knowledge.api}
          workspaceId={knowledge.workspaceId}
          sourceId={knowledgeCitation.sourceId}
          version={knowledgeCitation.version}
          title={knowledgeCitation.title}
          citation={knowledgeCitation}
        />
      </div>
    );
  }

  if (page === 'references') return <Sources references={trust} back={() => setPage(returnTo)} />;

  if (page === 'approval' && historicalApproval) {
    const event = live.events.find(
      (item) => item.seq === (historicalApproval.resolvedSeq ?? historicalApproval.requestedSeq),
    );
    return (
      <div className="view">
        <h1>历史审批详情</h1>
        <section className="panel">
          <h2>{approvalLabel[historicalApproval.status]}</h2>
          {event && (
            <p className="muted">
              审批时间 {formatTime(event.occurredAt)} · {statusLabel[timeline.status]}
            </p>
          )}
          <Note approval={historicalApproval} quoted={false} />
          {plan && knowledge && (
            <PlanCitations citations={plan.citations} open={setKnowledgeCitation} />
          )}
        </section>
        <div className="actions full-mobile">
          <button type="button" onClick={() => setPage('replay')}>
            返回运行回放
          </button>
        </div>
      </div>
    );
  }

  if (page === 'replay') {
    return (
      <div className="view">
        <div className="heading">
          <h1>运行回放</h1>
          <span className="badge">只读历史</span>
        </div>
        <p className="muted">选择事件可查看当时的运行状态与审批内容。</p>
        <RunSnapshot snapshot={agentSnapshot} />
        {plan && knowledge && (
          <PlanCitations citations={plan.citations} open={setKnowledgeCitation} />
        )}
        {historicalApproval && (
          <>
            <p>审批结果：{approvalLabel[historicalApproval.status]}</p>
            <div className="actions">
              <button type="button" onClick={() => setPage('approval')}>
                查看审批记录
              </button>
            </div>
          </>
        )}
        <Timeline
          groups={groups}
          approvals={live.approvals}
          replay={replaySeq}
          locate={setReplaySeq}
        />
        {selected && (
          <section className="panel" aria-label="事件详情">
            <h2>
              第 {selected.seq} 条事件 · {eventTitle(selected, live.approvals)}
            </h2>
            {selectedGroup && selectedGroup.first.seq !== selectedGroup.last.seq && (
              <label className="event-picker">
                片段序号
                <select
                  value={selected.seq}
                  onChange={(event) => setReplaySeq(Number(event.currentTarget.value))}
                >
                  {live.events
                    .slice(selectedGroup.first.seq - 1, selectedGroup.last.seq)
                    .map((event) => (
                      <option value={event.seq} key={event.seq}>
                        第 {event.seq} 条 · {formatTime(event.occurredAt)}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <p className="muted">当时状态：{statusLabel[timeline.status]}</p>
            <pre>{JSON.stringify(selected.data, null, 2)}</pre>
          </section>
        )}
        <div className="actions">
          <button
            type="button"
            onClick={() => {
              setReplaySeq(undefined);
              setPage('live');
            }}
          >
            返回运行结果
          </button>
          {timeline.references.length > 0 && (
            <CitationButton show={() => showReferences('replay')} />
          )}
          {projectLink}
          {agentSnapshot && (
            <button type="button" disabled={busy} onClick={() => compose()}>
              发起新运行
            </button>
          )}
        </div>
      </div>
    );
  }

  const amounts = fees(approval);
  const task = displayInput(run.input);
  const scenario = run.input.match(/\[\[scenario:([a-z0-9-]+)\]\]/)?.[1];
  const reference = live.references[0];
  const showEvidence = amounts.length > 0 || reference !== undefined;
  const pending = approval?.status === 'pending' && live.status === 'waiting_approval';
  const active = ['queued', 'running', 'waiting_approval'].includes(live.status);
  if (plan && knowledge) {
    const note = approval ? approvalText(approval) : plan.arguments;
    const [firstCitation] = plan.citations;
    const rejected = approval?.status === 'rejected';
    const saved =
      approval?.status === 'approved' &&
      live.events.some(
        (event) =>
          event.eventType === 'tool.completed' && eventField(event, 'call_id') === approval.callId,
      );
    const cancelled = live.status === 'cancelled';
    return (
      <div className="view knowledge-view">
        <button
          type="button"
          className="mobile-only knowledge-back"
          disabled={busy}
          onClick={knowledge.back}
        >
          返回知识库
        </button>
        <div className="heading">
          <h1>{title}</h1>
          <span className="badge" data-state={live.status} role="status">
            {rejected ? '已拒绝' : statusLabel[live.status]}
          </span>
        </div>
        {pending && <p className="muted">核对笔记参数，再决定是否保存。</p>}
        <section className="panel knowledge-plan" aria-label="笔记参数">
          <small>笔记标题</small>
          <h2>{note.title}</h2>
          <PlanContent content={note.content} />
          <PlanCitations
            citations={plan.citations}
            open={plan.citations.length > 1 ? setKnowledgeCitation : undefined}
          />
          {plan.citations.length === 1 && firstCitation && (
            <button
              type="button"
              className="knowledge-tinted"
              onClick={() => setKnowledgeCitation(firstCitation)}
            >
              查看引用原文
            </button>
          )}
          {active && !saved && (
            <div className="actions knowledge-run-actions" role="group" aria-label="运行操作">
              {pending && (
                <div className="actions">
                  <button
                    type="button"
                    className="primary"
                    disabled={busy}
                    onClick={() => decide(approval.callId, 'approve')}
                  >
                    批准保存笔记
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => decide(approval.callId, 'reject')}
                  >
                    拒绝保存
                  </button>
                </div>
              )}
              <button type="button" className="knowledge-quiet" disabled={busy} onClick={cancel}>
                取消运行
              </button>
            </div>
          )}
        </section>
        {saved && (
          <p className="knowledge-feedback" data-tone="success" role="status">
            已保存笔记「{note.title}」。
          </p>
        )}
        {rejected && (
          <p className="knowledge-feedback" data-tone="warning" role="status">
            审批已拒绝，笔记未写入。
          </p>
        )}
        {cancelled && !saved && (
          <p className="muted">
            {approval?.status === 'approved'
              ? '运行已取消，尚未确认保存结果。'
              : '运行已取消，笔记未写入。'}
          </p>
        )}
        {live.status === 'failed' && <p role="alert">{live.error ?? '运行未完成，请重试。'}</p>}
        <Timeline groups={groups} approvals={live.approvals} pending={pending} />
        <div className="actions">
          <button
            type="button"
            className="knowledge-quiet desktop-only"
            disabled={busy}
            onClick={knowledge.back}
          >
            返回知识库
          </button>
          {!active && live.events.length > 0 && (
            <button type="button" onClick={() => setPage('replay')}>
              回放运行
            </button>
          )}
          {live.status === 'failed' && (
            <button type="button" disabled={busy} onClick={retry}>
              重试运行
            </button>
          )}
        </div>
      </div>
    );
  }
  const approved = live.status === 'completed' && approval?.status === 'approved';
  const rejected = live.status === 'completed' && approval?.status === 'rejected';
  const savedNote = approved ? approvalText(approval) : undefined;
  const savedHeading = savedNote ? `已保存笔记「${savedNote.title}」` : undefined;
  const normalizeText = (value: string) => value.trim().replace(/\s+/g, ' ');
  const repeatedSummaries = new Set<string>();
  if (savedNote) repeatedSummaries.add(normalizeText(`${savedHeading}。 ${savedNote.content}`));
  if (rejected) {
    repeatedSummaries.add(`审批已拒绝，未保存「${approvalText(approval).title}」。`);
    repeatedSummaries.add('已取消保存');
  }
  const visibleMessages = live.messages.filter(
    ({ content }) => !repeatedSummaries.has(normalizeText(content)),
  );
  const displayOutput =
    live.output &&
    !visibleMessages.some(
      ({ content }) => normalizeText(content) === normalizeText(live.output ?? ''),
    )
      ? live.output
      : undefined;
  const isCancelled = live.status === 'cancelled';
  const hasResponse = Boolean(displayOutput || visibleMessages.length);
  const resultHeading =
    savedHeading ??
    (rejected
      ? '笔记未保存'
      : live.status === 'failed'
        ? '运行未生成完整结果'
        : isCancelled && hasResponse
          ? '取消前收到的回复'
          : live.status === 'completed' && hasResponse
            ? '运行结果'
            : '任务内容');
  const renderedMessages = visibleMessages.length > 0 && (
    <div className="messages" aria-label="Agent 回复">
      {visibleMessages.map((message) => (
        <p className="note-content" key={message.id}>
          {message.content}
        </p>
      ))}
    </div>
  );
  const separateMessages = approved || rejected || pending;

  return (
    <div className="view">
      <div className="heading">
        <h1>{title}</h1>
        <span className="badge" data-state={live.status} role="status">
          {statusLabel[live.status]}
        </span>
      </div>
      <RunSnapshot snapshot={agentSnapshot} />
      {pending && <p className="muted">请核对将要写入的笔记内容，再决定是否保存。</p>}
      <div className={showEvidence ? 'run-grid' : 'run-grid single'}>
        <div className="run-note">
          {pending && (
            <section className="panel approval" aria-labelledby="approval-title">
              <h2 id="approval-title" className="icon-heading">
                <img alt="" src={fileIcon} />
                {approval.name === 'save_note' ? '保存核对笔记' : approval.name}
              </h2>
              <Note approval={approval} quoted={live.references.length > 0} paper />
              {reference && (
                <div className="mobile-reference">
                  <small className="muted">依据：{reference.title}（示例资料）。</small>
                  <CitationButton show={() => showReferences('live')} />
                </div>
              )}
              <div className="actions">
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => decide(approval.callId, 'approve')}
                >
                  批准保存笔记
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => decide(approval.callId, 'reject')}
                >
                  拒绝保存
                </button>
              </div>
            </section>
          )}
          {!pending && (
            <section className="panel result" data-state={live.status}>
              <h2>{resultHeading}</h2>
              {approved && (
                <Note approval={approval} quoted={reference !== undefined} showTitle={false} />
              )}
              {live.status === 'failed' && (
                <>
                  <p role="alert">已保留收到的回复和运行事件。你可以重试这次运行。</p>
                  {agentSnapshot && (
                    <p className="muted">重试会用这个项目当前发布的版本发起一次新运行。</p>
                  )}
                  {scenario && (
                    <p>
                      当前使用模拟场景 <code>{scenario}</code>。编辑任务时可移除场景标记。
                    </p>
                  )}
                  {live.error && (
                    <details>
                      <summary>查看错误详情</summary>
                      <p>{live.error}</p>
                    </details>
                  )}
                </>
              )}
              {rejected && (
                <p className="muted">「{approvalText(approval).title}」的保存请求已拒绝。</p>
              )}
              {!approved &&
                !rejected &&
                live.status !== 'failed' &&
                (displayOutput || !hasResponse || active) && (
                  <p className="note-content">{displayOutput || task}</p>
                )}
              {!separateMessages && renderedMessages}
              {reference && (
                <div className="mobile-reference">
                  <CitationButton show={() => showReferences('live')} />
                </div>
              )}
            </section>
          )}
          {separateMessages && renderedMessages}
        </div>
        {showEvidence && (
          <Evidence
            amounts={amounts}
            references={live.references}
            show={() => showReferences('live')}
          />
        )}
      </div>
      <Timeline groups={groups} approvals={live.approvals} pending={pending} />
      <div className="actions">
        {active && (
          <button type="button" disabled={busy} onClick={cancel}>
            取消运行
          </button>
        )}
        {!active && live.events.length > 0 && (
          <button type="button" onClick={() => setPage('replay')}>
            回放运行
          </button>
        )}
        {live.status === 'failed' && (
          <>
            <button type="button" disabled={busy} onClick={retry}>
              重试运行
            </button>
            <button type="button" onClick={() => compose(true)}>
              编辑任务
            </button>
          </>
        )}
        {projectLink}
        <button type="button" className="primary" disabled={busy} onClick={() => compose()}>
          {active ? '发起新运行' : '继续会话'}
        </button>
      </div>
    </div>
  );
}
