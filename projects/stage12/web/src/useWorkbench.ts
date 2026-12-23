import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, createApi } from './api';
import type { ApprovalDecision, KnowledgePlanRequest, Run, Session, Workspace } from './api';
import { WorkbenchConnection } from './connection';
import type { ConnectionStatus } from './connection';
import { isTerminalEvent, projectRun, withTravelScenario } from './timeline';
import type { RunEvent } from './timeline';

export const travelTitle = '上海差旅费用核对';
export const travelInput = '请核对上海差旅住宿费，并保存核对笔记。';

// 会话里的运行通知会成批到达，合并成一次列表请求。
const RUNS_REFRESH_DELAY_MS = 100;

type Failure = { error: unknown; retry: () => void; retryAt: number };
type RunsStatus = { status: 'loading' | 'loaded' } | { status: 'failed'; failure: Failure };
type Page =
  | 'list'
  | 'new'
  | 'compose'
  | 'edit'
  | 'run'
  | 'projects'
  | 'knowledge'
  | 'tasks'
  | 'enterprise'
  | 'sync'
  | 'permissions';

function mergeRuns(previous: Run[], incoming: Run[]) {
  const runs = new Map(previous.map((run) => [run.id, run]));
  for (const run of incoming) {
    if ((runs.get(run.id)?.lastSeq ?? 0) <= run.lastSeq) runs.set(run.id, run);
  }
  return [...runs.values()].sort((first, second) =>
    first.createdAt.localeCompare(second.createdAt),
  );
}

function recoverableFailure(error: unknown, retry: () => void): Failure {
  const seconds =
    error instanceof ApiError && error.status === 429 ? (error.retryAfterSeconds ?? 1) : 0;
  return { error, retry, retryAt: Date.now() + seconds * 1000 };
}

/** 上一次提交的响应丢失后，服务端会在下一次提交时找回那次运行。 */
export function recoveredRunId(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.details?.reason !== 'run_recovered') return;
  const { runId } = error.details;
  return typeof runId === 'string' ? runId : undefined;
}

export type WorkbenchScope = {
  tenantId: string;
  tenantName: string;
  selectionHeader?: string;
  workspace?: Workspace;
  sessions?: Session[];
};

export function useWorkbench(
  token: string,
  scope: WorkbenchScope | undefined,
  tenantReady: boolean,
) {
  const tenantId = scope?.selectionHeader;
  const api = useMemo(() => createApi(token, undefined, tenantId), [token, tenantId]);
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(() =>
    scope?.workspace ? [scope.workspace] : null,
  );
  const [workspaceId, setWorkspaceId] = useState(scope?.workspace?.id ?? '');
  const [loadedSessions, setLoadedSessions] = useState<Record<string, Session[]>>(() =>
    scope?.workspace && scope.sessions ? { [scope.workspace.id]: scope.sessions } : {},
  );
  const [runs, setRuns] = useState<Run[]>([]);
  const [eventsByRun, setEventsByRun] = useState<Record<string, RunEvent[]>>({});
  const [historyErrors, setHistoryErrors] = useState<
    Partial<Record<string, { message: string; retrying: boolean }>>
  >({});
  const [sessionId, setSessionId] = useState('');
  const [runId, setRunId] = useState('');
  const [page, setPage] = useState<Page>('list');
  const [runsStatus, setRunsStatus] = useState<RunsStatus>({ status: 'loading' });
  const [gettingWorkspaces, setGettingWorkspaces] = useState(!scope?.workspace);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [connection, setConnection] = useState<{ status: ConnectionStatus; detail?: string }>({
    status: 'connecting',
  });
  const clientRef = useRef<WorkbenchConnection | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const sessionKeys = useRef(new Map<string, { title: string; idempotencyKey: string }>());
  const keys = useRef(new Map<string, string>());
  const knownRuns = useRef(new Set<string>());
  const receivedSeq = useRef(new Map<string, number>());
  const announceRun = useRef<((sessionId: string, runId: string) => void) | null>(null);
  useEffect(() => () => mutation.current?.abort(), []);

  const report = useCallback((error: unknown, retry: () => void) => {
    setFailure(recoverableFailure(error, retry));
  }, []);

  const addRuns = useCallback((incoming: Run[]) => {
    for (const { id } of incoming) knownRuns.current.add(id);
    setRuns((current) => mergeRuns(current, incoming));
  }, []);

  useEffect(() => {
    if (!tenantReady || scope?.workspace) return;
    const controller = new AbortController();
    async function load() {
      setGettingWorkspaces(true);
      try {
        const list = await api.listWorkspaces(controller.signal);
        if (controller.signal.aborted) return;
        setWorkspaces(list);
        setWorkspaceId(list[0]?.id ?? '');
      } catch (error) {
        if (!controller.signal.aborted) report(error, () => void load());
      } finally {
        if (!controller.signal.aborted) setGettingWorkspaces(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [api, report, scope, tenantReady]);

  useEffect(() => {
    if (!workspaceId || scope?.sessions) return;
    const controller = new AbortController();
    async function load() {
      setSessionsLoading(true);
      try {
        const list = await api.listSessions(workspaceId, controller.signal);
        if (controller.signal.aborted) return;
        setLoadedSessions((current) => {
          // 列表请求发出后，当页仍可能创建并先收到新会话。
          const sessions = new Map(
            [...list, ...(current[workspaceId] ?? [])].map((s) => [s.id, s]),
          );
          return { ...current, [workspaceId]: [...sessions.values()] };
        });
      } catch (error) {
        if (!controller.signal.aborted) report(error, () => void load());
      } finally {
        if (!controller.signal.aborted) setSessionsLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [api, report, scope, workspaceId]);

  useEffect(() => {
    if (!sessionId) return;
    const controller = new AbortController();
    const announced = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loading = false;
    let loaded = false;
    async function load() {
      clearTimeout(timer);
      timer = undefined;
      loading = true;
      // 这次响应包含此前通知过的运行。
      announced.clear();
      // 刷新列表时不回到加载状态，正在填写的内容会保留。
      if (!loaded) setRunsStatus({ status: 'loading' });
      try {
        const list = await api.listRuns(sessionId, controller.signal);
        if (controller.signal.aborted) return;
        addRuns(list);
        loaded = true;
        setRunsStatus({ status: 'loaded' });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (loaded) report(error, () => void load());
        else {
          setRunsStatus({
            status: 'failed',
            failure: recoverableFailure(error, () => void load()),
          });
        }
      } finally {
        loading = false;
      }
      refreshLater();
    }
    // 订阅会从头重放会话里的全部运行，列表里已有的不再请求。
    function refreshLater() {
      if (!loaded || loading || timer !== undefined || controller.signal.aborted) return;
      if ([...announced].every((id) => knownRuns.current.has(id))) return;
      timer = setTimeout(() => void load(), RUNS_REFRESH_DELAY_MS);
    }
    announceRun.current = (session, id) => {
      if (session !== sessionId || knownRuns.current.has(id)) return;
      announced.add(id);
      refreshLater();
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
      announceRun.current = null;
    };
  }, [addRuns, api, report, sessionId]);

  useEffect(() => {
    const controller = new AbortController();
    const client = new WorkbenchConnection(api, {
      onRunEvents(id, batch) {
        if (controller.signal.aborted) return;
        receivedSeq.current.set(id, batch.at(-1)!.seq);
        setEventsByRun((current) => {
          const events = new Map((current[id] ?? []).map((event) => [event.seq, event]));
          for (const event of batch) events.set(event.seq, event);
          return { ...current, [id]: [...events.values()].sort((a, b) => a.seq - b.seq) };
        });
      },
      onRunCreated(session, id) {
        if (!controller.signal.aborted) announceRun.current?.(session, id);
      },
      onTopicError(topic, message, retrying) {
        if (controller.signal.aborted || !topic.startsWith('run:')) return;
        const id = topic.slice('run:'.length);
        setHistoryErrors((current) => ({ ...current, [id]: { message, retrying } }));
      },
      onTopicReady(topic) {
        if (controller.signal.aborted) return;
        const id = topic.slice('run:'.length);
        setHistoryErrors((current) => (current[id] ? { ...current, [id]: undefined } : current));
      },
      onStatus(status, detail) {
        if (!controller.signal.aborted) setConnection({ status, detail });
      },
      onUnauthorized(error) {
        if (!controller.signal.aborted) report(error, () => client.reconnect());
      },
    });
    clientRef.current = client;
    return () => {
      controller.abort();
      client.close();
      clientRef.current = null;
    };
  }, [api, report]);

  const sessions = loadedSessions[workspaceId] ?? [];
  const session = sessions.find((item) => item.id === sessionId);
  const sessionRuns = useMemo(
    () =>
      runs
        .filter((item) => item.sessionId === sessionId)
        .map((item) => {
          const timeline = projectRun(item, eventsByRun[item.id] ?? []);
          return {
            ...item,
            status: timeline.status,
            lastSeq: Math.max(item.lastSeq, timeline.lastSeq),
          };
        }),
    [eventsByRun, runs, sessionId],
  );
  const run = sessionRuns.find((item) => item.id === runId) ?? sessionRuns.at(-1);
  const activeRunIds = sessionRuns
    .filter((item) => ['queued', 'running', 'waiting_approval'].includes(item.status))
    .slice(-30)
    .map(({ id }) => id);
  // 已经收到终态的运行不会再有新事件，切回来时不重新读取。
  const lastEvent = run && eventsByRun[run.id]?.at(-1);
  const selectedIds = run && !(lastEvent && isTerminalEvent(lastEvent)) ? [run.id] : [];
  const watchedIds = [...new Set([...activeRunIds, ...selectedIds])].join(',');

  useEffect(() => {
    const topics = watchedIds
      ? watchedIds.split(',').map((id) => ({ id, lastSeq: receivedSeq.current.get(id) }))
      : [];
    clientRef.current?.watch(sessionId || null, topics);
  }, [api, sessionId, watchedIds]);

  function selectSession(id: string, next: Page = 'run') {
    if (id !== sessionId) setRunsStatus({ status: 'loading' });
    setSessionId(id);
    setRunId('');
    setPage(next);
    setFailure(null);
  }

  async function perform(action: (signal: AbortSignal) => Promise<void>) {
    if (mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setFailure(null);
    try {
      await action(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) report(error, () => void perform(action));
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function addSession(title: string, purpose: string, signal: AbortSignal, select = true) {
    const key = JSON.stringify([workspaceId, purpose]);
    const previous = sessionKeys.current.get(key);
    const idempotencyKey =
      previous?.title === title ? previous.idempotencyKey : crypto.randomUUID();
    sessionKeys.current.set(key, { title, idempotencyKey });
    const created = await api.createSession(workspaceId, title, signal, idempotencyKey);
    signal.throwIfAborted();
    sessionKeys.current.delete(key);
    setLoadedSessions((current) => ({
      ...current,
      [workspaceId]: [
        ...(current[workspaceId] ?? []).filter((item) => item.id !== created.id),
        created,
      ],
    }));
    if (select) selectSession(created.id, 'compose');
    return created;
  }

  async function send(
    id: string,
    input: string | KnowledgePlanRequest,
    signal: AbortSignal,
    projectId?: string,
  ) {
    const key = JSON.stringify([id, input, projectId ?? null]);
    const idempotencyKey = keys.current.get(key) ?? crypto.randomUUID();
    keys.current.set(key, idempotencyKey);
    try {
      const created = await api.createRun(id, input, idempotencyKey, signal, projectId);
      signal.throwIfAborted();
      keys.current.delete(key);
      addRuns([created]);
      setRunId(created.id);
      setPage('run');
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 429
      ) {
        keys.current.delete(key);
      }
      throw error;
    }
  }

  const incident =
    failure ?? (page === 'run' && runsStatus.status === 'failed' ? runsStatus.failure : null);

  function retry() {
    if (!incident || Date.now() < incident.retryAt) return;
    if (failure) setFailure(null);
    incident.retry();
  }

  function startTravel() {
    let id = sessionId;
    void perform(async (signal) => {
      if (!id) id = (await addSession(travelTitle, 'travel', signal)).id;
      await send(id, withTravelScenario(travelInput), signal);
    });
  }

  const knowledgeSessions = useRef(new Map<string, string>());

  function startKnowledgeRun(input: KnowledgePlanRequest) {
    const key = JSON.stringify([workspaceId, input.answerId]);
    void perform(async (signal) => {
      let id = knowledgeSessions.current.get(key);
      if (!id) {
        id = (await addSession(input.title, `knowledge:${input.answerId}`, signal, false)).id;
        knowledgeSessions.current.set(key, id);
      }
      await send(id, input, signal);
      setRunsStatus({ status: 'loading' });
      setSessionId(id);
      knowledgeSessions.current.delete(key);
    });
  }

  return {
    api,
    workspaces,
    workspaceId,
    sessions,
    session,
    sessionRuns,
    run,
    page,
    busy,
    failure: incident,
    connection,
    gettingWorkspaces,
    sessionsLoading,
    runsStatus: runsStatus.status,
    events: run ? (eventsByRun[run.id] ?? []) : [],
    historyError: run && historyErrors[run.id],
    clearFailure: () => setFailure(null),
    reconnect: () => clientRef.current?.reconnect(),
    retry,
    setPage,
    selectSession,
    openNewSession: () => {
      sessionKeys.current.delete(JSON.stringify([workspaceId, 'manual']));
      selectSession('', 'new');
    },
    selectRun(id: string) {
      setRunId(id);
      setFailure(null);
      setPage('run');
    },
    openRecoveredRun() {
      const id = recoveredRunId(failure?.error);
      if (!id) return;
      void perform(async (signal) => {
        const recovered = await api.getRun(id, signal);
        signal.throwIfAborted();
        addRuns([recovered]);
        selectSession(recovered.sessionId);
        setRunId(recovered.id);
      });
    },
    createSession: (title: string) =>
      void perform(async (signal) => {
        await addSession(title, 'manual', signal);
      }),
    startTravel,
    startKnowledgeRun,
    startRun: (input: string, projectId: string | undefined, onStarted: () => void) =>
      void perform(async (signal) => {
        await send(sessionId, withTravelScenario(input), signal, projectId);
        onStarted();
      }),
    retryRun: () => {
      if (!run) return;
      const plan = run.knowledgePlan;
      void perform((signal) =>
        send(
          run.sessionId,
          plan ? { answerId: plan.answerId, title: plan.arguments.title } : run.input,
          signal,
          run.agentSnapshot?.projectId,
        ),
      );
    },
    decide(callId: string, decision: ApprovalDecision) {
      if (run)
        void perform(async (signal) => {
          const updated = await api.decideApproval(run.id, callId, decision, signal);
          signal.throwIfAborted();
          addRuns([updated]);
        });
    },
    cancel() {
      if (run)
        void perform(async (signal) => {
          const updated = await api.cancelRun(run.id, signal);
          signal.throwIfAborted();
          addRuns([updated]);
        });
    },
  };
}
