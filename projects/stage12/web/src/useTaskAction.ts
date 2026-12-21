import { useEffect, useRef, useState } from 'react';
import type { Stage12Task, Stage12TaskCreateRequest } from '@mll/contracts';
import { ApiError } from './api';
import type { TaskApi } from './api';

export type TaskCommand =
  | { kind: 'create'; body: Stage12TaskCreateRequest; key: string }
  | { kind: 'decision'; runId: string; decision: 'approve' | 'reject' }
  | { kind: 'cancel'; runId: string }
  | { kind: 'retry'; runId: string; executionId: string; key: string };

export type TaskActionError = {
  command: TaskCommand;
  error: unknown;
  retryAt: number;
  retryable: boolean;
};

function sendCommand(api: TaskApi, command: TaskCommand, signal: AbortSignal) {
  switch (command.kind) {
    case 'create':
      return api.createTask(command.body, command.key, signal);
    case 'decision':
      return api.decideTask(command.runId, command.decision, signal);
    case 'cancel':
      return api.cancelTask(command.runId, signal);
    case 'retry':
      return api.retryTask(command.runId, command.executionId, command.key, signal);
  }
}

export function useTaskAction(api: TaskApi, workspaceId: string) {
  const storageKey = `stage12:task:create:${workspaceId}`;
  const [createKey, setCreateKey] = useState<string | undefined>(() => {
    try {
      return window.sessionStorage.getItem(storageKey) ?? undefined;
    } catch {
      return undefined;
    }
  });
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState<Record<string, TaskActionError>>({});
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function clear(target: string) {
    setFailures((current) => {
      if (!current[target]) return current;
      const next = { ...current };
      delete next[target];
      return next;
    });
  }

  function rememberCreate(key?: string) {
    setCreateKey(key);
    try {
      if (key) window.sessionStorage.setItem(storageKey, key);
      else window.sessionStorage.removeItem(storageKey);
    } catch {
      // 存储不可用时，当前页面仍可重试。
    }
  }

  function finishCreateRecovery() {
    if (request.current) return;
    rememberCreate();
    clear('');
  }

  async function perform(command: TaskCommand, apply?: (task: Stage12Task) => void) {
    if (request.current) return;
    const controller = new AbortController();
    const target = command.kind === 'create' ? '' : command.runId;
    request.current = controller;
    setBusy(true);
    clear(target);
    if (command.kind === 'create') rememberCreate(command.key);
    try {
      const task = await sendCommand(api, command, controller.signal);
      if (controller.signal.aborted) return;
      apply?.(task);
      if (command.kind === 'create') rememberCreate();
    } catch (error) {
      if (controller.signal.aborted) return;
      const retryAt =
        error instanceof ApiError && error.status === 429
          ? Date.now() + (error.retryAfterSeconds ?? 1) * 1000
          : 0;
      const retryable =
        !(error instanceof ApiError) ||
        error.retryable ||
        error.status === 0 ||
        error.status >= 500;
      setFailures((current) => ({ ...current, [target]: { command, error, retryAt, retryable } }));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return { busy, failures, createKey, perform, clear, finishCreateRecovery };
}
