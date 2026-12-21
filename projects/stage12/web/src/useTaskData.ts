import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Stage12Task,
  Stage12TaskEvent,
  Stage12TaskListResponse,
  Stage12TaskStatus,
  Stage12TaskSummary,
} from '@mll/contracts';
import { ApiError } from './api';
import type { TaskApi } from './api';

const activeStatuses: ReadonlySet<Stage12TaskStatus> = new Set([
  'planning',
  'waiting_approval',
  'queued',
  'running',
  'retry_wait',
]);

export function taskIsActive(status: Stage12TaskStatus) {
  return activeStatuses.has(status);
}

export function taskErrorMessage(error: unknown) {
  return error instanceof ApiError ? error.message : '暂时无法连接工作台，请重试。';
}

function timestampKey(value: string) {
  // Go 的时间戳可能包含纳秒，补齐小数位后再比较。
  const utc = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(value);
  return utc ? `${utc[1]}.${(utc[2] ?? '').padEnd(9, '0')}Z` : value;
}

function compareTaskUpdates(first: Stage12TaskSummary, second: Stage12TaskSummary) {
  return timestampKey(first.updatedAt).localeCompare(timestampKey(second.updatedAt));
}

type TaskSnapshot = { task: Stage12TaskSummary; fromDetail: boolean };

function reconcileTask(
  tasks: Map<string, TaskSnapshot>,
  incoming: Stage12TaskSummary,
  fromDetail: boolean,
) {
  const current = tasks.get(incoming.runId);
  const order = current ? compareTaskUpdates(incoming, current.task) : 1;
  if (order > 0 || (order === 0 && (fromDetail || !current?.fromDetail))) {
    tasks.set(incoming.runId, { task: incoming, fromDetail });
  }
}

function currentTasks(tasks: Map<string, TaskSnapshot>) {
  return [...tasks.values()]
    .map(({ task }) => task)
    .sort((a, b) => timestampKey(b.createdAt).localeCompare(timestampKey(a.createdAt)));
}

export function retryDelay(error: unknown) {
  if (!(error instanceof ApiError)) return 5000;
  if (error.status === 429) return Math.max(1000, (error.retryAfterSeconds ?? 1) * 1000);
  return error.retryable ? 5000 : undefined;
}

export function mergeTaskEvents(
  existing: Stage12TaskEvent[],
  incoming: Stage12TaskEvent[],
  runId: string,
) {
  const events = new Map(existing.map((event) => [event.seq, event]));
  for (const event of incoming) {
    if (event.runId === runId && Number.isSafeInteger(event.seq) && event.seq > 0) {
      if (!events.has(event.seq)) events.set(event.seq, event);
    }
  }
  return [...events.values()].sort((left, right) => left.seq - right.seq);
}

export function taskEventCursor(events: Stage12TaskEvent[]) {
  let cursor = 0;
  for (const event of events) {
    if (event.seq !== cursor + 1) break;
    cursor = event.seq;
  }
  return cursor;
}

export function usePolling(
  load: (signal: AbortSignal) => Promise<number | undefined>,
  enabled: boolean,
) {
  const [generation, setGeneration] = useState(0);
  const refresh = useCallback(() => setGeneration((current) => current + 1), []);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function next() {
      const delay = await load(controller.signal);
      if (!controller.signal.aborted && delay !== undefined) {
        timer = window.setTimeout(() => void next(), delay);
      }
    }
    void next();
    window.addEventListener('online', refresh);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener('online', refresh);
    };
  }, [enabled, generation, load, refresh]);

  return refresh;
}

export function useTaskListing(api: TaskApi, workspaceId: string, enabled: boolean) {
  const [listing, setListing] = useState<Stage12TaskListResponse>();
  const [error, setError] = useState<unknown>();
  const snapshots = useRef(new Map<string, TaskSnapshot>());
  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        const next = await api.listTasks(workspaceId, signal);
        if (!signal.aborted) {
          for (const task of next.tasks) reconcileTask(snapshots.current, task, false);
          setListing({ ...next, tasks: currentTasks(snapshots.current) });
          setError(undefined);
        }
        return next.tasks.some(({ status }) => taskIsActive(status)) ? 4000 : 8000;
      } catch (error) {
        if (!signal.aborted) setError(error);
        return retryDelay(error);
      }
    },
    [api, workspaceId],
  );
  const refresh = usePolling(load, enabled);

  const upsert = useCallback((task: Stage12Task) => {
    reconcileTask(snapshots.current, task, true);
    const tasks = currentTasks(snapshots.current);
    setListing((current) => {
      if (!current) return current;
      return { ...current, tasks };
    });
  }, []);
  return { listing, error, refresh, upsert };
}

export function useTaskDetail(
  api: TaskApi,
  runId: string,
  initial: Stage12Task | undefined,
  enabled: boolean,
  onUpdate: (task: Stage12Task) => void,
) {
  const [task, setTask] = useState(initial);
  const [events, setEvents] = useState<Stage12TaskEvent[]>([]);
  const [error, setError] = useState<unknown>();
  const [eventError, setEventError] = useState<unknown>();
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const history = useRef<Stage12TaskEvent[]>([]);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [detail, changes] = await Promise.allSettled([
        api.getTask(runId, signal),
        api.listTaskEvents(runId, taskEventCursor(history.current), signal),
      ]);
      if (signal.aborted) return;
      if (detail.status === 'fulfilled') {
        setTask((current) =>
          current && compareTaskUpdates(current, detail.value) > 0 ? current : detail.value,
        );
        onUpdate(detail.value);
        setError(undefined);
      } else {
        setError(detail.reason);
      }
      if (changes.status === 'fulfilled') {
        history.current = mergeTaskEvents(history.current, changes.value, runId);
        setEvents(history.current);
        setEventsLoaded(true);
        setEventError(undefined);
      } else {
        setEventError(changes.reason);
      }

      const failures = [detail, changes].filter((result) => result.status === 'rejected');
      if (failures.length > 0) {
        const delays = failures.flatMap(({ reason }) => retryDelay(reason) ?? []);
        return delays.length > 0 ? Math.max(...delays) : undefined;
      }
      return detail.status === 'fulfilled' && taskIsActive(detail.value.status) ? 1000 : 6000;
    },
    [api, onUpdate, runId],
  );
  const refresh = usePolling(load, enabled);
  return { task, setTask, events, eventsLoaded, error, eventError, refresh };
}
