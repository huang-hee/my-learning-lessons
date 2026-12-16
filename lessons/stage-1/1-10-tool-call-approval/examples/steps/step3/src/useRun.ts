import { useEffect, useState } from 'react';
import { authHeaders, eventsUrl, type AgentApi } from './agentApi.ts';
import type { AgentEvent } from './events.ts';
import { readEvents } from './readEvents.ts';
import { initialRun, reduceRun, type RunState } from './runState.ts';

// region use-run
/**
 * 订阅一个任务的事件流，用 reduceRun（1.9）把事件变成状态。
 * 这一版只连一次：断线后不重连，1.11 再补上断线续传。这个文件是现成的，练习里不用改。
 */
export function useRun(runId: string | null, api: AgentApi): RunState {
  // 状态和它属于哪个任务放在一起：换了任务，旧任务的状态自然作废，不用在 effect 里重置
  const [entry, setEntry] = useState<{ runId: string | null; state: RunState }>({
    runId,
    state: initialRun,
  });
  const { baseUrl, apiKey } = api;

  useEffect(() => {
    if (runId === null) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(eventsUrl({ baseUrl, apiKey }, runId), {
          headers: authHeaders({ baseUrl, apiKey }),
          signal: controller.signal,
        });
        if (!response.ok || response.body === null) return;
        for await (const { data } of readEvents(response.body)) {
          const event = JSON.parse(data) as AgentEvent;
          setEntry((current) => ({
            runId,
            state: reduceRun(current.runId === runId ? current.state : initialRun, event),
          }));
        }
      } catch {
        // 断线、页面卸载：这一版不处理，1.11 讲怎么续传
      }
    })();
    return () => controller.abort();
  }, [runId, baseUrl, apiKey]);

  return entry.runId === runId ? entry.state : initialRun;
}
// endregion use-run
