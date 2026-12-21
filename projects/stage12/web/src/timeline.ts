import type { Stage12EventEnvelope, Stage12RunStatus } from '@mll/contracts';
import type { Run } from './api.ts';

export type RunEvent = Pick<
  Stage12EventEnvelope,
  'runId' | 'seq' | 'eventType' | 'occurredAt' | 'data'
>;

export interface TimelineMessage {
  id: string;
  content: string;
  completed: boolean;
}

export interface TimelineApproval {
  callId: string;
  name: string;
  arguments: Record<string, unknown>;
  status: 'pending' | 'approved' | 'rejected' | 'interrupted';
  requestedSeq: number;
  resolvedSeq: number | null;
}

export interface TimelineReference {
  id: string;
  title: string;
  excerpt: string;
  eventSeq: number;
}

export interface RunTimeline {
  status: Stage12RunStatus;
  lastSeq: number;
  events: RunEvent[];
  messages: TimelineMessage[];
  approvals: TimelineApproval[];
  references: TimelineReference[];
  error: string | null;
  output: string | null;
}

const SCENARIO_MARKER = /\[\[scenario:[a-z0-9-]+\]\]/;
const TRAVEL_EXAMPLE = /^请核对上海差旅住宿费[，,]\s*并保存核对笔记[。.!！?？]?$/u;
const SAMPLE_REFERENCE = /《([^》\n]+)》\s*(第\s*[\d.]+\s*条)\s*（示例资料）/;

export function withTravelScenario(input: string): string {
  return TRAVEL_EXAMPLE.test(input.trim()) ? `[[scenario:travel-note]] ${input}` : input;
}

export function displayInput(input: string): string {
  return input.replaceAll(new RegExp(SCENARIO_MARKER.source, 'g'), '').trim();
}

export function isTerminalEvent(event: RunEvent): boolean {
  return ['run.completed', 'run.failed', 'run.cancelled'].includes(event.eventType);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

function asText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

// 投影和补洞都只消费从游标出发连续的事件。前面的空洞补齐前，不应用后面的状态。
export function contiguousEvents(
  runId: string,
  after: number,
  events: readonly RunEvent[],
): RunEvent[] {
  const ordered = events
    .filter(
      (event) => event.runId === runId && Number.isSafeInteger(event.seq) && event.seq > after,
    )
    .sort((left, right) => left.seq - right.seq);
  const contiguous: RunEvent[] = [];
  let cursor = after;
  for (const event of ordered) {
    if (event.seq <= cursor) continue;
    if (event.seq !== cursor + 1) break;
    contiguous.push(event);
    cursor = event.seq;
  }
  return contiguous;
}

function readReference(text: string, eventSeq: number): TimelineReference | undefined {
  const match = SAMPLE_REFERENCE.exec(text);
  if (match === null) return;
  const title = `${match[1]} ${match[2]}`;
  const excerpt = text
    .slice(0, match.index)
    .replace(/\n\s*依据[：:]\s*$/, '')
    .trim()
    .split(/\n\s*\n/)
    .at(-1);
  return { id: title, title, excerpt: excerpt || match[0], eventSeq };
}

function applyMessage(
  messages: Map<string, TimelineMessage>,
  type: string,
  data: Record<string, unknown>,
): void {
  const id = asText(data.message_id);
  if (id === undefined) return;
  const message = messages.get(id);
  if (type === 'message.completed') {
    const content = asText(data.content);
    if (content !== undefined) messages.set(id, { id, content, completed: true });
  } else if (!message?.completed) {
    const delta = asText(data.delta);
    if (delta !== undefined) {
      messages.set(id, { id, content: (message?.content ?? '') + delta, completed: false });
    }
  }
}

export function projectRun(run: Run, events: readonly RunEvent[]): RunTimeline {
  const ordered = contiguousEvents(run.id, 0, events);
  const messages = new Map<string, TimelineMessage>();
  const approvals = new Map<string, TimelineApproval>();
  const references = new Map<string, TimelineReference>();
  let status: Stage12RunStatus = 'queued';
  let output: string | null = null;
  let error: string | null = null;
  let lastSeq = 0;

  for (const event of ordered) {
    lastSeq = event.seq;
    const data = asRecord(event.data) ?? {};
    let referenceText: string | undefined;
    switch (event.eventType) {
      case 'run.started':
        status = 'running';
        break;
      case 'message.delta':
      case 'message.completed':
        applyMessage(messages, event.eventType, data);
        if (event.eventType === 'message.completed') referenceText = asText(data.content);
        break;
      case 'tool.approval_required': {
        const callId = asText(data.call_id);
        const name = asText(data.name);
        const args = asRecord(data.arguments);
        if (callId !== undefined && name !== undefined && args !== undefined) {
          approvals.set(callId, {
            callId,
            name,
            arguments: args,
            status: 'pending',
            requestedSeq: event.seq,
            resolvedSeq: null,
          });
          status = 'waiting_approval';
          referenceText = asText(args.content);
        }
        break;
      }
      case 'tool.approval_resolved': {
        const callId = asText(data.call_id);
        const approval = callId === undefined ? undefined : approvals.get(callId);
        if (
          approval?.status === 'pending' &&
          (data.decision === 'approve' || data.decision === 'reject')
        ) {
          approval.status = data.decision === 'approve' ? 'approved' : 'rejected';
          approval.arguments = asRecord(data.arguments) ?? approval.arguments;
          approval.resolvedSeq = event.seq;
          status = 'running';
        }
        break;
      }
      case 'run.completed':
        status = 'completed';
        output = asText(data.output) ?? null;
        break;
      case 'run.failed':
        status = 'failed';
        error = asText(asRecord(data.error)?.message) ?? null;
        break;
      case 'run.cancelled':
        status = 'cancelled';
        break;
    }

    if (referenceText !== undefined) {
      const reference = readReference(referenceText, event.seq);
      if (reference !== undefined && !references.has(reference.id))
        references.set(reference.id, reference);
    }

    if (isTerminalEvent(event)) {
      for (const approval of approvals.values()) {
        if (approval.status === 'pending') {
          approval.status = 'interrupted';
          approval.resolvedSeq = event.seq;
        }
      }
      break;
    }
  }

  if (lastSeq === 0 || run.lastSeq > lastSeq) status = run.status;
  return {
    status,
    lastSeq,
    messages: [...messages.values()],
    approvals: [...approvals.values()],
    references: [...references.values()],
    events: ordered.slice(0, lastSeq),
    error,
    output,
  };
}
