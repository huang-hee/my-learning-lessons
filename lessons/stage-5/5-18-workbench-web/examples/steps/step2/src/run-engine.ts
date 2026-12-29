import type {
  AgentEvent,
  Citation,
  EventType,
  Knowledge,
  LogEntry,
  Payloads,
  ReportArgs,
  RunRecord,
  Session,
  SourceState,
} from './contracts.ts';
import { KnowledgeError } from './knowledge.ts';

type Run = RunRecord & { cancel: AbortController };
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
  /** 每个会话的全部任务，最后一个是当前任务 */
  protected runs = new Map<string, Run[]>();
  private sources = new Map<string, SourceRequest>();
  private listeners = new Set<() => void>();
  private revision = 0;

  protected readonly knowledge: Knowledge;

  constructor(knowledge: Knowledge) {
    this.knowledge = knowledge;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getRevision = () => this.revision;

  /** 不写编号时取当前任务 */
  getRun(sessionId: string, runId?: string): Run | undefined {
    const runs = this.getRuns(sessionId);
    return runId === undefined ? runs.at(-1) : runs.find(({ id }) => id === runId);
  }

  getRuns(sessionId: string): readonly Run[] {
    return this.runs.get(sessionId) ?? [];
  }

  restore(sessionId: string, records: readonly RunRecord[]) {
    void sessionId;
    void records;
    // 把存下来的记录合并进来，同一个任务以事件多的为准。
  }

  interrupt(sessionId: string) {
    void sessionId;
    // 上次没等到答复的任务，补一条失败。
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
    for (const { cancel } of [...this.runs.values()].flat()) cancel.abort();
    for (const { cancel } of this.sources.values()) cancel.abort();
    this.runs.clear();
    this.sources.clear();
  }

  protected changed() {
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
