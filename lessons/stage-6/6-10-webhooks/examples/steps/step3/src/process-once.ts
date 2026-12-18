// #region process-once
import type { PolicyEvent } from './event.ts';

export function processOnce(apply: (event: PolicyEvent) => Promise<void>) {
  const done = new Set<string>();
  const pending = new Map<string, Promise<void>>();

  return async (event: PolicyEvent): Promise<'applied' | 'duplicate'> => {
    if (done.has(event.id)) return 'duplicate';

    const shared = pending.get(event.id);
    if (shared) {
      await shared;
      return 'duplicate';
    }

    const task = Promise.resolve().then(async () => {
      await apply(event);
      done.add(event.id);
    });
    pending.set(event.id, task);

    try {
      await task;
      return 'applied';
    } finally {
      pending.delete(event.id);
    }
  };
}
// #endregion process-once
