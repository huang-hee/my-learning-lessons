import { useEffect, useRef, useState } from 'react';
import type { ReplayApi, Run, RunEvent, Scope } from './model.ts';

// 历史和实时会送来同一条事件，按序号合并，每条只留一份。
function mergeEvents(history: readonly RunEvent[], live: readonly RunEvent[]): RunEvent[] {
  const bySeq = new Map([...history, ...live].map((event) => [event.seq, event]));
  return [...bySeq.values()].sort((left, right) => left.seq - right.seq);
}

export function useRuns(api: ReplayApi, scope: Scope, refresh: number) {
  const [rows, setRows] = useState<readonly Run[]>();
  const [runId, setRunId] = useState<string>();
  const [events, setEvents] = useState<readonly RunEvent[]>([]);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const requestEpoch = useRef(0);
  const subscriptionEpoch = useRef(0);
  const selected = rows?.find((row) => row.id === runId);
  const selectedId = selected?.id;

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
    if (selectedId === undefined) return;
    const epoch = subscriptionEpoch.current;
    let active = true;
    const unsubscribe = api.subscribe(scope, selectedId, (event) => {
      if (active && subscriptionEpoch.current === epoch) setEvents((items) => [...items, event]);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [api, scope, selectedId]);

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

  const timeline = selected ? mergeEvents(selected.events, events) : [];
  return { rows, selected, events: timeline, error, select, reset, retry };
}
