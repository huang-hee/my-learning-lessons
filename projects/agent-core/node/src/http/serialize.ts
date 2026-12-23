import type { RunEvent } from '../store/events.ts';
import type { Message } from '../store/messages.ts';
import type { Note } from '../store/notes.ts';
import type { Run } from '../store/runs.ts';

/** 内部用驼峰命名，接口按规格用下划线命名，只在这里转换。 */
export function toRunJson(run: Run): Record<string, unknown> {
  return {
    id: run.id,
    session_id: run.sessionId,
    status: run.status,
    input: run.input,
    ...(run.agentSnapshot === null ? {} : { agent_snapshot: run.agentSnapshot }),
    output: run.output,
    error: run.error,
    last_seq: run.lastSeq,
    steps: run.steps,
    created_at: run.createdAt,
    updated_at: run.updatedAt,
    ended_at: run.endedAt,
  };
}

export function toMessageJson(message: Message): Record<string, unknown> {
  return {
    id: message.id,
    run_id: message.runId,
    role: message.role,
    content: message.content,
    ...(message.toolCallId === null ? {} : { tool_call_id: message.toolCallId }),
    ...(message.toolName === null ? {} : { tool_name: message.toolName }),
    created_at: message.createdAt,
  };
}

export function toNoteJson(note: Note): Record<string, unknown> {
  return {
    id: note.id,
    run_id: note.runId,
    title: note.title,
    content: note.content,
    created_at: note.createdAt,
  };
}

export function toEventJson(event: RunEvent): Record<string, unknown> {
  return {
    seq: event.seq,
    run_id: event.runId,
    type: event.type,
    at: event.createdAt,
    data: event.data,
  };
}
