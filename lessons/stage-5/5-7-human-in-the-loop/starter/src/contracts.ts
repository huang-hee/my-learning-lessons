export type Note = { title: string; content: string };

export type Decision = 'approve' | 'reject';
export type ApprovalBody = { decision: 'approve'; arguments?: Note } | { decision: 'reject' };
export type ApprovalKey = { run_id: string; call_id: string };

type Envelope = { run_id: string; seq: number; at: string };

export type AgentEvent = Envelope &
  (
    | {
        type: 'tool.approval_required';
        data: { call_id: string; name: 'save_note'; arguments: Note };
      }
    | {
        type: 'tool.approval_resolved';
        data: { call_id: string; decision: Decision; arguments: Note };
      }
    | { type: 'tool.completed'; data: { call_id: string; result: { note_id: string } } }
    | { type: 'tool.failed'; data: { call_id: string; error: { code: string; message: string } } }
    | { type: 'run.completed'; data: { output: string } }
    | { type: 'run.cancelled'; data: Record<string, never> }
  );

export type Review = {
  key: ApprovalKey;
  original: Note;
  final?: Note;
  decision?: Decision;
  status: 'waiting_approval' | 'running' | 'completed' | 'cancelled';
};
