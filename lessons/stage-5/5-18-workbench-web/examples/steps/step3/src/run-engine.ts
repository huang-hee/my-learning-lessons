import type {
  AgentEvent,
  Citation,
  EventType,
  Knowledge,
  LogEntry,
  Payloads,
  ReportArgs,
  Session,
  SourceState,
} from './contracts.ts';
import { KnowledgeError, verifiedExcerpt } from './knowledge.ts';
import { project } from './projection.ts';

type Run = { id: string; entries: LogEntry[]; cancel: AbortController };
type SourceRequest = { cancel: AbortController; state: SourceState };

export const emptySource: SourceState = {
  status: 'idle',
  citation: null,
  excerpt: '',
  markdown: '',
  issue: '',
};

function errorText(error: unknown) {
  return error instanceof KnowledgeError ? error.message : '知识库暂时无法响应，请重试。';
}

function validLength(value: string, limit: number) {
  return value.length > 0 && Array.from(value).length <= limit;
}

export class RunEngine {
  private runs = new Map<string, Run>();
  private sources = new Map<string, SourceRequest>();
  private listeners = new Set<() => void>();
  private revision = 0;
  private count = 0;

  private readonly knowledge: Knowledge;

  constructor(knowledge: Knowledge) {
    this.knowledge = knowledge;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getRevision = () => this.revision;

  getRun(sessionId: string): Run | undefined {
    return this.runs.get(sessionId);
  }

  getSource(sessionId: string): SourceState {
    return this.sources.get(sessionId)?.state ?? emptySource;
  }

  clearSource(sessionId: string) {
    const request = this.sources.get(sessionId);
    if (!request) return;
    this.sources.delete(sessionId);
    request.cancel.abort();
    this.changed();
  }

  dispose() {
    for (const { cancel } of this.runs.values()) cancel.abort();
    for (const { cancel } of this.sources.values()) cancel.abort();
    this.runs.clear();
    this.sources.clear();
  }

  private changed() {
    this.revision++;
    for (const listener of this.listeners) listener();
  }

  private append<T extends EventType>(
    run: Run,
    type: T,
    data: Payloads[T],
    sidecar: Omit<LogEntry, 'event'> = {},
  ) {
    const event = {
      type,
      data,
      run_id: run.id,
      seq: run.entries.length + 1,
      at: new Date().toISOString(),
    } as AgentEvent;
    run.entries = [...run.entries, { event, ...sidecar }];
    this.changed();
  }

  async start(session: Session, input: string): Promise<void> {
    const previous = this.runs.get(session.id);
    if (previous) {
      const status = project(previous.id, previous.entries).status;
      if (status === 'running' || status === 'waiting_approval') return;
    }

    const question = input.trim();
    if (!validLength(question, 240)) return;
    this.clearSource(session.id);
    const run = { id: `run_${++this.count}`, entries: [], cancel: new AbortController() };
    this.runs.set(session.id, run);
    this.append(run, 'run.started', {});
    const isCurrent = () => this.runs.get(session.id) === run && !run.cancel.signal.aborted;

    try {
      const response = await this.knowledge.ask(session.kbId, question, run.cancel.signal);
      if (!isCurrent()) return;
      const message_id = `msg_${run.id}`;
      if (response.status === 'refused') {
        const refusal =
          response.reason === 'ambiguous'
            ? '问题匹配多个制度条款，请缩小提问范围。'
            : '差旅知识库没有足够证据回答这个问题。';
        this.append(run, 'message.completed', { message_id, content: refusal }, { refusal });
        this.append(run, 'run.completed', { output: refusal });
        return;
      }
      this.append(
        run,
        'message.completed',
        { message_id, content: response.answer },
        { evidence: response.citations },
      );
      const proposal = {
        call_id: `call_${run.id}`,
        name: 'save_note' as const,
        arguments: { title: session.title, content: response.answer },
      };
      this.append(run, 'tool.requested', proposal);
      this.append(run, 'tool.approval_required', proposal);
    } catch (error) {
      if (!isCurrent()) return;
      this.append(run, 'run.failed', {
        error: { code: 'internal_error', message: errorText(error) },
      });
    }
  }

  stop(sessionId: string, runId: string) {
    const run = this.runs.get(sessionId);
    if (!run || run.id !== runId) return;
    const status = project(run.id, run.entries).status;
    if (status !== 'running' && status !== 'waiting_approval') return;
    run.cancel.abort();
    this.append(run, 'run.cancelled', {});
  }

  decide(
    sessionId: string,
    runId: string,
    callId: string,
    decision: 'approve' | 'reject',
    input: ReportArgs,
  ) {
    void sessionId;
    void runId;
    void callId;
    void decision;
    void input;
    // 保存当前审批决定，再依据决定记录执行结果。
  }

  async readSource(sessionId: string, runId: string, citation: Citation): Promise<void> {
    const run = this.runs.get(sessionId);
    if (!run || run.id !== runId || !project(run.id, run.entries).citations.includes(citation)) {
      return;
    }

    this.clearSource(sessionId);
    const request: SourceRequest = {
      cancel: new AbortController(),
      state: { ...emptySource, status: 'loading', citation },
    };
    this.sources.set(sessionId, request);
    this.changed();
    try {
      const document = await this.knowledge.document(citation, request.cancel.signal);
      const excerpt = verifiedExcerpt(citation, document);
      request.state = { ...request.state, status: 'ready', excerpt, markdown: document.markdown };
    } catch (error) {
      request.state = { ...request.state, status: 'error', issue: errorText(error) };
    }
    if (this.sources.get(sessionId) === request && this.runs.get(sessionId) === run) this.changed();
  }
}
