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
export function attachCapture(record: (name: string, details?: unknown) => void): () => void {
  const onError = (event: ErrorEvent) => {
    if (event instanceof ErrorEvent) record('runtime_error');
  };
  const onRejection = () => record('promise_rejection');
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  const observer = globalThis.PerformanceObserver?.supportedEntryTypes.includes('measure')
    ? new PerformanceObserver((list) => {
        for (const entry of list.getEntriesByName('policy_lookup', 'measure')) {
          record('policy_lookup', entry.duration);
        }
      })
    : undefined;
  observer?.observe({ type: 'measure' });

  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    observer?.disconnect();
  };
}
// #endregion attach-listeners
