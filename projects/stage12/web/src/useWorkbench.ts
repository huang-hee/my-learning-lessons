import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, createApi } from './api';
import type { ApprovalDecision, KnowledgePlanRequest, Run, Session, Workspace } from './api';
import { WorkbenchConnection } from './connection';
import type { ConnectionStatus } from './connection';
import { projectRun, withTravelScenario } from './timeline';
import type { RunEvent } from './timeline';

export const travelTitle = '上海差旅费用核对';
export const travelInput = '请核对上海差旅住宿费，并保存核对笔记。';

type Failure = { error: unknown; retry: () => void; retryAt: number };
type Page =
  | 'list'
  | 'new'
  | 'compose'
  | 'edit'
  | 'run'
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

export function useWorkbench(token: string) {
  const api = useMemo(() => createApi(token), [token]);
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [workspaceId, setWorkspaceId] = useState('');
  const [loadedSessions, setLoadedSessions] = useState<Record<string, Session[]>>({});
  const [runs, setRuns] = useState<Run[]>([]);
  const [eventsByRun, setEventsByRun] = useState<Record<string, RunEvent[]>>({});
  const [sessionId, setSessionId] = useState('');
  const [runId, setRunId] = useState('');
  const [page, setPage] = useState<Page>('list');
  const [runsLoaded, setRunsLoaded] = useState(false);
  const [gettingWorkspaces, setGettingWorkspaces] = useState(true);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [connection, setConnection] = useState<{ status: ConnectionStatus; detail?: string }>({
    status: 'connecting',
  });
  const clientRef = useRef<WorkbenchConnection | null>(null);
  const locked = useRef(false);
  const keys = useRef(new Map<string, string>());

  const report = useCallback((error: unknown, retry: () => void) => {
    const seconds =
      error instanceof ApiError && error.status === 429 ? (error.retryAfterSeconds ?? 1) : 0;
    setFailure({ error, retry, retryAt: Date.now() + seconds * 1000 });
  }, []);

  useEffect(() => {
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
  }, [api, report]);

  useEffect(() => {
    if (!workspaceId) return;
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
  }, [api, report, workspaceId]);

  useEffect(() => {
    if (!sessionId) return;
    const controller = new AbortController();
    async function load() {
      try {
        const list = await api.listRuns(sessionId, controller.signal);
        if (!controller.signal.aborted) setRuns((previous) => mergeRuns(previous, list));
      } catch (error) {
        if (!controller.signal.aborted) report(error, () => void load());
      } finally {
        if (!controller.signal.aborted) setRunsLoaded(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [api, report, sessionId]);

  useEffect(() => {
    const controller = new AbortController();
    const client = new WorkbenchConnection(api, {
      onRunEvents(id, batch) {
        if (controller.signal.aborted) return;
        setEventsByRun((current) => {
          const events = new Map((current[id] ?? []).map((event) => [event.seq, event]));
          for (const event of batch) events.set(event.seq, event);
          return { ...current, [id]: [...events.values()].sort((a, b) => a.seq - b.seq) };
        });
      },
      onRunCreated(session, id) {
        async function load() {
          try {
            const run = await api.getRun(id, controller.signal);
            if (!controller.signal.aborted && run.sessionId === session) {
              setRuns((current) => mergeRuns(current, [run]));
            }
          } catch (error) {
            if (!controller.signal.aborted) report(error, () => void load());
          }
        }
        void load();
      },
      onStatus(status, detail) {
        if (!controller.signal.aborted) setConnection({ status, detail });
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
  const watchedIds = [...new Set(run ? [...activeRunIds, run.id] : activeRunIds)].join(',');

  useEffect(() => {
    const topics = watchedIds ? watchedIds.split(',').map((id) => ({ id })) : [];
    clientRef.current?.watch(sessionId || null, topics);
  }, [api, sessionId, watchedIds]);

  function selectSession(id: string, next: Page = 'run') {
    if (id !== sessionId) setRunsLoaded(false);
    setSessionId(id);
    setRunId('');
    setPage(next);
    setFailure(null);
  }

  async function perform(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      report(error, () => void perform(action));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function addSession(title: string, select = true) {
    const created = await api.createSession(workspaceId, title);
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

  async function send(id: string, input: string | KnowledgePlanRequest) {
    const key = JSON.stringify([id, input]);
    const idempotencyKey = keys.current.get(key) ?? crypto.randomUUID();
    keys.current.set(key, idempotencyKey);
    try {
      const created = await api.createRun(id, input, idempotencyKey);
      keys.current.delete(key);
      setRuns((current) => mergeRuns(current, [created]));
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

  function retry() {
    if (!failure || Date.now() < failure.retryAt) return;
    setFailure(null);
    failure.retry();
  }

  function startTravel() {
    let id = sessionId;
    void perform(async () => {
      if (!id) id = (await addSession(travelTitle)).id;
      await send(id, withTravelScenario(travelInput));
    });
  }

  const knowledgeSessions = useRef(new Map<string, string>());

  function startKnowledgeRun(input: KnowledgePlanRequest) {
    const key = JSON.stringify([workspaceId, input.answerId]);
    void perform(async () => {
      let id = knowledgeSessions.current.get(key);
      if (!id) {
        id = (await addSession(input.title, false)).id;
        knowledgeSessions.current.set(key, id);
      }
      await send(id, input);
      setRunsLoaded(false);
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
    failure,
    connection,
    gettingWorkspaces,
    sessionsLoading,
    runsLoaded,
    events: run ? (eventsByRun[run.id] ?? []) : [],
    clearFailure: () => setFailure(null),
    reconnect: () => clientRef.current?.reconnect(),
    retry,
    setPage,
    selectSession,
    selectWorkspace(id: string) {
      setWorkspaceId(id);
      selectSession('', 'list');
    },
    selectRun(id: string) {
      setRunId(id);
      setFailure(null);
      setPage('run');
    },
    createSession: (title: string) =>
      void perform(async () => {
        await addSession(title);
      }),
    startTravel,
    startKnowledgeRun,
    startRun: (input: string) => void perform(() => send(sessionId, withTravelScenario(input))),
    retryRun: () => {
      if (!run) return;
      const plan = run.knowledgePlan;
      void perform(() =>
        send(
          run.sessionId,
          plan ? { answerId: plan.answerId, title: plan.arguments.title } : run.input,
        ),
      );
    },
    decide(callId: string, decision: ApprovalDecision) {
      if (run)
        void perform(async () => {
          const updated = await api.decideApproval(run.id, callId, decision);
          setRuns((current) => mergeRuns(current, [updated]));
        });
    },
    cancel() {
      if (run)
        void perform(async () => {
          const updated = await api.cancelRun(run.id);
          setRuns((current) => mergeRuns(current, [updated]));
        });
    },
  };
}
