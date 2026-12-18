// #region project-event
import { KINDS, LIMIT, type EventName, type Report } from './events';

export function toReport(name: string, details?: unknown): Report | undefined {
  if (!Object.hasOwn(KINDS, name)) return;
  const event = name as EventName;
  const id = crypto.randomUUID();
  if (event === 'policy_lookup') {
    if (typeof details !== 'number' || !Number.isFinite(details) || details < 0) return;
    const durationMs = Math.min(LIMIT.durationMs, Math.round(details / 10) * 10);
    return { id, name: event, kind: KINDS[event], durationMs };
  }
  return { id, name: event, kind: KINDS[event] } as Report;
}
// #endregion project-event

// #region attach-listeners
export function attachCapture(_record: (name: string, details?: unknown) => void): () => void {
  void _record;
  return () => {};
}
// #endregion attach-listeners
