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
import { KnowledgeError } from './knowledge.ts';

type Run = { id: string; entries: LogEntry[]; cancel: AbortController };
type SourceRequest = { cancel: AbortController; state: SourceState };

export const emptySource: SourceState = {
  status: 'idle',
  citation: null,
  excerpt: '',
  markdown: '',
  issue: '',
};

export function errorText(error: unknown) {
  return error instanceof KnowledgeError ? error.message : '知识库暂时无法响应，请重试。';
}

export function validLength(value: string, limit: number) {
  return value.length > 0 && Array.from(value).length <= limit;
}

export class RunEngine {
  private runs = new Map<string, Run>();
  private sources = new Map<string, SourceRequest>();
  private listeners = new Set<() => void>();
  private revision = 0;
  protected count = 0;

  protected readonly knowledge: Knowledge;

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

  protected append<T extends EventType>(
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

  start(session: Session, input: string): Promise<void> {
    void session;
    void input;
    // 向指定会话追加 run.started，并在知识库返回后写入结果。
    return Promise.resolve();
  }

  stop(sessionId: string, runId: string) {
    void sessionId;
    void runId;
    // 只停止匹配且仍在执行的任务。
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

  readSource(sessionId: string, runId: string, citation: Citation): Promise<void> {
    void sessionId;
    void runId;
    void citation;
    // 回读并验证这一条证据，再向当前面板提交结果。
    return Promise.resolve();
  }
}
