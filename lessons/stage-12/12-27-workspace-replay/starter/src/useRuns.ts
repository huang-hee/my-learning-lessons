import { useEffect, useState } from 'react';
import type { ReplayApi, Run, RunEvent, Scope } from './model.ts';

export function useRuns(api: ReplayApi, scope: Scope, refresh: number) {
  const [rows, setRows] = useState<readonly Run[]>();
  const [runId, setRunId] = useState<string>();
  const [events, setEvents] = useState<readonly RunEvent[]>([]);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const selected = rows?.find((row) => row.id === runId);

  useEffect(() => {
    const request = new AbortController();
    void api.listRuns(scope, request.signal).then(
      (data) => {
        setRows(data);
        setError('');
      },
      () => {
        setError('运行列表暂时不可用');
      },
    );
    return () => request.abort();
  }, [api, scope, attempt, refresh]);

  useEffect(() => {
    if (!selected) return;
    api.subscribe(scope, selected.id, (event) => setEvents((items) => [...items, event]));
  }, [api, scope, selected]);

  function select(id: string) {
    setRunId(id);
    setEvents([]);
  }

  function reset(previousRunId?: string) {
    setRows(undefined);
    setRunId(previousRunId);
    setEvents([]);
    setError('');
  }

  function retry() {
    setError('');
    setRows(undefined);
    setAttempt((value) => value + 1);
  }

  const timeline = selected ? [...selected.events, ...events] : [];
  return { rows, selected, events: timeline, error, select, reset, retry };
}
