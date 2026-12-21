import { useCallback, useEffect, useRef, useState } from 'react';
import type { Stage12DesktopNote } from '@mll/contracts';
import { ApiError } from './api';
import type { SyncApi } from './api';
import { DraftChangedError, draftKey, updateDraft } from './syncDraftStorage';
import type { DraftScope, LocalDraft } from './syncDraftStorage';

type Operation = 'pull' | 'audit' | 'save' | 'sync' | 'conflict' | 'resolve' | 'export';
type DraftFailure = { kind: Operation | 'storage'; access?: number; changed?: boolean };
type Outcome = 'saved' | 'synced' | 'accepted' | 'merged' | 'exported';

export function useSyncDraft(api: SyncApi, scope: DraftScope, native: boolean, offline: boolean) {
  const { workspaceId, eventId } = scope;
  const [remote, setRemote] = useState<Stage12DesktopNote>();
  const [local, setLocal] = useState<LocalDraft>();
  const [busy, setBusy] = useState<Operation>();
  const [failure, setFailure] = useState<DraftFailure>();
  const [outcome, setOutcome] = useState<Outcome>();
  const active = useRef<AbortController | null>(null);
  const storageChanged = useRef(false);

  useEffect(() => () => active.current?.abort(), []);

  const readLocal = useCallback(
    () => updateDraft({ workspaceId, eventId }, { kind: 'read' }, native),
    [eventId, native, workspaceId],
  );

  useEffect(() => {
    if (native || !remote || failure?.access) return;
    const key = draftKey({ workspaceId, eventId });
    let mounted = true;
    function onStorage(event: StorageEvent) {
      if (event.key !== key && event.key !== null) return;
      if (active.current) {
        storageChanged.current = true;
        return;
      }
      void readLocal().then(
        (value) => {
          if (active.current) storageChanged.current = true;
          else if (mounted) setLocal(value);
        },
        () => {
          if (mounted && !active.current) {
            setLocal(undefined);
            setFailure({ kind: 'storage' });
          }
        },
      );
    }
    window.addEventListener('storage', onStorage);
    return () => {
      mounted = false;
      window.removeEventListener('storage', onStorage);
    };
  }, [eventId, failure?.access, native, readLocal, remote, workspaceId]);

  async function run(kind: Operation, work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setBusy(kind);
    setFailure(undefined);
    setOutcome(undefined);
    try {
      await work(signal);
    } catch (error) {
      if (signal.aborted) return;
      const access =
        error instanceof ApiError && [401, 403, 404].includes(error.status)
          ? error.status
          : undefined;
      const changed = error instanceof DraftChangedError;
      setFailure({ kind, access, changed });
      if (changed) storageChanged.current = true;
    } finally {
      if (!signal.aborted) {
        while (storageChanged.current && !signal.aborted) {
          storageChanged.current = false;
          try {
            const latest = await readLocal();
            if (!signal.aborted) setLocal(latest);
          } catch {
            if (!signal.aborted) {
              setLocal(undefined);
              setFailure({ kind: 'storage' });
            }
          }
        }
        if (!signal.aborted) setBusy(undefined);
      }
      active.current = null;
    }
  }

  function verifyScope(note: Stage12DesktopNote) {
    if (note.workspaceId !== workspaceId || note.eventId !== eventId)
      throw new Error('返回的备注与当前回执不一致。');
    return note;
  }

  async function getNote(signal: AbortSignal) {
    const result = verifyScope(await api.getDesktopNote(workspaceId, eventId, signal));
    signal.throwIfAborted();
    return result;
  }

  function pull(kind: 'pull' | 'audit' = 'pull') {
    if (offline) return;
    return run(kind, async (signal) => {
      const note = await getNote(signal);
      setRemote((current) => (!current || note.version >= current.version ? note : current));
      try {
        const existing = await readLocal();
        signal.throwIfAborted();
        const { pending, conflict } = existing;
        const snapshot = { text: note.text, version: note.version };
        const next = await updateDraft(
          scope,
          pending && conflict && note.version >= conflict.version
            ? { kind: 'conflict', key: pending.key, ...snapshot }
            : { kind: 'refresh', ...snapshot },
          native,
        );
        if (!signal.aborted) setLocal(next);
      } catch {
        if (!signal.aborted) {
          setLocal(undefined);
          setFailure({ kind: 'storage' });
        }
      }
    });
  }

  function save(text: string, onDone: () => void) {
    if (!local || !remote?.canWrite || failure?.access) return;
    return run('save', async (signal) => {
      const next = await updateDraft(scope, { kind: 'save', text }, native, local);
      if (signal.aborted) return;
      setLocal(next);
      setOutcome('saved');
      onDone();
    });
  }

  function sync() {
    if (offline || !remote?.canWrite || !local?.pending || local.conflict || failure?.access)
      return;
    return run('sync', async (signal) => {
      const current = await readLocal();
      signal.throwIfAborted();
      const { pending, deviceId } = current;
      if (!pending || current.conflict || pending.key !== local.pending?.key)
        throw new DraftChangedError();
      const { key, baseVersion, text } = pending;
      let result: Stage12DesktopNote;
      try {
        result = verifyScope(
          await api.saveDesktopNote({ ...scope, deviceId, baseVersion, text }, key, signal),
        );
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof ApiError && error.status === 403) {
          setRemote({ ...remote, canWrite: false });
          setFailure({ kind: 'sync' });
          return;
        }
        if (!(
          error instanceof ApiError &&
          error.status === 409 &&
          error.code === 'invalid_request'
        ))
          throw error;
        setBusy('conflict');
        const note = await getNote(signal);
        const next = await updateDraft(
          scope,
          { kind: 'conflict', key, version: note.version, text: note.text },
          native,
        );
        if (!signal.aborted) {
          setLocal(next);
          setRemote(note);
        }
        return;
      }
      signal.throwIfAborted();
      if (result.version !== baseVersion + 1 || result.text !== text)
        throw new Error('同步结果与待同步草稿不一致。');
      let next = await updateDraft(
        scope,
        { kind: 'ack', key, version: result.version, text: result.text },
        native,
      );
      // 幂等重试可能返回较早的回执，保留已经看过的云端版本。
      if (!next.pending && remote.version > result.version)
        next = await updateDraft(
          scope,
          { kind: 'refresh', version: remote.version, text: remote.text },
          native,
        );
      if (!signal.aborted) {
        setLocal(next);
        setRemote((previous) =>
          !previous || result.version >= previous.version ? result : previous,
        );
        if (!next.pending) setOutcome('synced');
      }
    });
  }

  function resolve(text: string | null, onDone: () => void) {
    if (!local?.conflict || !remote?.canWrite || failure?.access) return;
    return run('resolve', async (signal) => {
      const next = await updateDraft(
        scope,
        text === null ? { kind: 'accept' } : { kind: 'merge', text },
        native,
        local,
      );
      if (signal.aborted) return;
      setLocal(next);
      setOutcome(text === null ? 'accepted' : 'merged');
      onDone();
    });
  }

  function exportRecord() {
    if (!native || !local || failure?.access) return;
    return run('export', async (signal) => {
      await updateDraft(scope, { kind: 'export' }, native);
      if (!signal.aborted) setOutcome('exported');
    });
  }

  return { local, remote, busy, failure, outcome, pull, save, sync, resolve, exportRecord };
}
