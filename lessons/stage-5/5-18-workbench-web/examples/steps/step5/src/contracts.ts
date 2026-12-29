export type Session = { id: string; title: string; question: string; kbId: string };
export type ReportArgs = { title: string; body: string };
type SaveNoteArgs = { title: string; content: string };

export type Citation = {
  kbId: string;
  doc_id: string;
  title: string;
  version: number;
  start: number;
  end: number;
  quote: string;
};

export type DocumentVersion = { doc_id: string; title: string; version: number; markdown: string };
export type AskResult =
  | { status: 'answered'; answer: string; citations: Citation[] }
  | { status: 'refused'; reason: 'no_evidence' | 'ambiguous' };
export type Knowledge = {
  ask(kbId: string, question: string, signal: AbortSignal): Promise<AskResult>;
  document(citation: Citation, signal: AbortSignal): Promise<DocumentVersion>;
};

export type Payloads = {
  'run.started': Record<string, never>;
  'message.completed': { message_id: string; content: string };
  'tool.requested': { call_id: string; name: 'save_note'; arguments: SaveNoteArgs };
  'tool.approval_required': { call_id: string; name: 'save_note'; arguments: SaveNoteArgs };
  'tool.approval_resolved': {
    call_id: string;
    decision: 'approve' | 'reject';
    arguments: SaveNoteArgs;
  };
  'tool.completed': { call_id: string; result: { note_id: string } };
  'tool.failed': { call_id: string; error: { code: string; message: string } };
  'run.completed': { output: string };
  'run.failed': { error: { code: string; message: string } };
  'run.cancelled': Record<string, never>;
};
export type EventType = keyof Payloads;
export type AgentEvent = {
  [T in EventType]: { seq: number; run_id: string; type: T; at: string; data: Payloads[T] };
}[EventType];

export type LogEntry = { event: AgentEvent; evidence?: Citation[]; refusal?: string };
/** 一次核对的全部记录。存进浏览器、恢复、回放都用它 */
export type RunRecord = { id: string; question: string; entries: LogEntry[] };
export type Status = 'idle' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';
export type NodeId = 'ask' | 'review' | 'save';
export type NodeState = 'ready' | 'active' | 'done' | 'failed' | 'skipped';
export type RunView = {
  status: Status;
  answer: string;
  citations: Citation[];
  approval: { callId: string; args: ReportArgs } | null;
  report: ReportArgs | null;
  issue: string;
  nodes: { id: NodeId; title: string; state: NodeState }[];
};
export type SourceState = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  citation: Citation | null;
  excerpt: string;
  markdown: string;
  issue: string;
};

const labels: Record<EventType, string> = {
  'run.started': '开始核对',
  'message.completed': '收到知识库答复',
  'tool.requested': '准备报告参数',
  'tool.approval_required': '等待人工确认',
  'tool.approval_resolved': '记录确认决定',
  'tool.completed': '报告已生成',
  'tool.failed': '报告生成失败',
  'run.completed': '核对完成',
  'run.failed': '核对失败',
  'run.cancelled': '已停止核对',
};

export function eventLabel(event: AgentEvent) {
  if (event.type === 'tool.failed' && event.data.error.code === 'tool_rejected') {
    return '报告生成跳过';
  }
  return labels[event.type];
}
