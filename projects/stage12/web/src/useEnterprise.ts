import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Stage12EnterpriseCreateRequest,
  Stage12EnterpriseOverview,
  Stage12EnterpriseReplayRequest,
} from '@mll/contracts';
import { ApiError } from './api';
import type { EnterpriseApi } from './api';
import { retryDelay, usePolling } from './useTaskData';

type CreateCommand = {
  kind: 'create';
  body: Stage12EnterpriseCreateRequest;
  key: string;
};

export type EnterpriseCommand =
  | { kind: 'connect'; key: string }
  | CreateCommand
  | { kind: 'replay'; eventId: string; body: Stage12EnterpriseReplayRequest; key: string };

export type EnterpriseFailure = {
  error: unknown;
  retryAt: number;
  retryable: boolean;
};

export function enterpriseFailure(error: unknown): EnterpriseFailure {
  const retryAfter =
    error instanceof ApiError && error.status === 429 ? retryDelay(error) : undefined;
  return {
    error,
    retryAt: retryAfter === undefined ? 0 : Date.now() + retryAfter,
    retryable: retryDelay(error) !== undefined,
  };
}

function storageKey(workspaceId: string) {
  return `stage12:enterprise:create:${workspaceId}`;
}

function readPendingCreate(workspaceId: string): CreateCommand | undefined {
  try {
    const raw = window.sessionStorage.getItem(storageKey(workspaceId));
    if (!raw) return;
    const entry = JSON.parse(raw) as Partial<CreateCommand>;
    const body = entry?.body;
    if (
      entry?.kind === 'create' &&
      typeof entry.key === 'string' &&
      /^[a-f\d-]{36}$/i.test(entry.key) &&
      body?.workspaceId === workspaceId &&
      (body.runId === null || (typeof body.runId === 'string' && body.runId.length > 0)) &&
      (body.decision === 'APPROVED' || body.decision === 'REJECTED') &&
      (body.scenario === 'normal' ||
        body.scenario === 'fail_once' ||
        body.scenario === 'always_fail')
    ) {
      const { runId, decision, scenario } = body;
      return { kind: 'create', key: entry.key, body: { workspaceId, runId, decision, scenario } };
    }
  } catch {
    // 浏览器禁用页面存储时在当前会话里保留重试。
  }
}

function storePendingCreate(workspaceId: string, command?: CreateCommand) {
  try {
    const key = storageKey(workspaceId);
    if (command) window.sessionStorage.setItem(key, JSON.stringify(command));
    else window.sessionStorage.removeItem(key);
  } catch {
    // 浏览器禁用页面存储时在当前会话里保留重试。
  }
}

export function useEnterprise(api: EnterpriseApi, workspaceId: string, active: boolean) {
  const [overview, setOverview] = useState<Stage12EnterpriseOverview>();
  const [readFailure, setReadFailure] = useState<EnterpriseFailure>();
  const [writeFailure, setWriteFailure] = useState<
    EnterpriseFailure & { command: EnterpriseCommand }
  >();
  const [pendingCreate, setPendingCreate] = useState(() => readPendingCreate(workspaceId));
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const revision = useRef(0);
  useEffect(() => () => request.current?.abort(), []);

  const load = useCallback(
    async (signal: AbortSignal) => {
      const startedAt = revision.current;
      try {
        const next = await api.getEnterprise(workspaceId, signal);
        if (signal.aborted || startedAt !== revision.current) return;
        setOverview(next);
        setReadFailure(undefined);
        const updating = next.receipts.some(({ deliveries }) => {
          const status = deliveries.at(-1)?.status;
          return status === 'pending' || status === 'retry_wait';
        });
        return updating ? 600 : 8000;
      } catch (error) {
        if (signal.aborted || startedAt !== revision.current) return;
        setReadFailure(enterpriseFailure(error));
        if (error instanceof ApiError && [401, 403, 404].includes(error.status))
          setOverview(undefined);
        return retryDelay(error);
      }
    },
    [api, workspaceId],
  );
  const refresh = usePolling(load, active && !busy);

  async function perform(command: EnterpriseCommand, onSuccess?: (eventId?: string) => void) {
    if (request.current || !active || !overview?.canWrite || readFailure) return;
    if (command.kind === 'replay' && !overview.canReplay) return;
    const controller = new AbortController();
    request.current = controller;
    revision.current += 1;
    setBusy(true);
    setWriteFailure(undefined);
    if (command.kind === 'create') {
      storePendingCreate(workspaceId, command);
      setPendingCreate(command);
    }
    try {
      if (command.kind === 'connect') {
        const connector = await api.connectEnterprise(workspaceId, command.key, controller.signal);
        if (controller.signal.aborted) return;
        setOverview((current) => current && { ...current, connector });
        onSuccess?.();
      } else {
        const receipt =
          command.kind === 'create'
            ? await api.createEnterpriseReceipt(command.body, command.key, controller.signal)
            : await api.replayEnterpriseReceipt(
                command.eventId,
                command.body,
                command.key,
                controller.signal,
              );
        if (controller.signal.aborted) return;
        setOverview((current) => {
          if (!current) return current;
          const existed = current.receipts.some(({ eventId }) => eventId === receipt.eventId);
          const receipts = existed
            ? current.receipts.map((entry) => (entry.eventId === receipt.eventId ? receipt : entry))
            : [receipt, ...current.receipts];
          return { ...current, receipts };
        });
        if (command.kind === 'create') {
          storePendingCreate(workspaceId);
          setPendingCreate(undefined);
        }
        onSuccess?.(receipt.eventId);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const failure = enterpriseFailure(error);
      if (
        command.kind === 'create' &&
        !failure.retryable &&
        !(error instanceof ApiError && (error.status === 401 || error.status === 403))
      ) {
        storePendingCreate(workspaceId);
        setPendingCreate(undefined);
      }
      setWriteFailure({ ...failure, command });
    } finally {
      request.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        refresh();
      }
    }
  }

  return { overview, readFailure, writeFailure, pendingCreate, busy, refresh, perform };
}
