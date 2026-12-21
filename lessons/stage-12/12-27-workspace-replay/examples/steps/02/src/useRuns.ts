import { useEffect, useRef, useState } from 'react';
import type { ReplayApi, Run, Scope } from './model.ts';

export function useRuns(api: ReplayApi, scope: Scope, refresh: number) {
  const [rows, setRows] = useState<readonly Run[]>();
  const [runId, setRunId] = useState<string>();
  const [events, setEvents] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const requestEpoch = useRef(0);
  const subscriptionEpoch = useRef(0);
  const selected = rows?.find((row) => row.id === runId);

  useEffect(() => {
    const request = new AbortController();
    const epoch = requestEpoch.current;
    let active = true;
    void api.listRuns(scope, request.signal).then(
      (data) => {
        if (!active || requestEpoch.current !== epoch) return;
        setRows(data);
        setError('');
      },
      () => {
        if (active && requestEpoch.current === epoch) setError('运行列表暂时不可用');
      },
    );
    return () => {
      active = false;
      request.abort();
    };
  }, [api, scope, attempt, refresh]);

  useEffect(() => {
    if (!selected) return;
    const epoch = subscriptionEpoch.current;
    let active = true;
    const unsubscribe = api.subscribe(scope, selected.id, (event) => {
      if (active && subscriptionEpoch.current === epoch) setEvents((items) => [...items, event]);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [api, scope, selected]);

  function select(id: string) {
    if (id === runId) return;
    subscriptionEpoch.current += 1;
    setRunId(id);
    setEvents([]);
  }

  function reset(previousRunId?: string) {
    requestEpoch.current += 1;
    subscriptionEpoch.current += 1;
    setRows(undefined);
    setRunId(previousRunId);
    setEvents([]);
    setError('');
  }

  function retry() {
    requestEpoch.current += 1;
    subscriptionEpoch.current += 1;
    setError('');
    setRows(undefined);
    setAttempt((value) => value + 1);
  }

  return { rows, selected, events, error, select, reset, retry };
}
