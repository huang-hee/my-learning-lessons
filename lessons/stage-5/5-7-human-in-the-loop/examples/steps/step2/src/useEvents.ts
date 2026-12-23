// 从服务端读事件。这个文件是现成的，练习里不用改。
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { Clock } from './clock.ts';
import type { ReviewAgent } from './contracts.ts';
import type { AgentEvent } from './events.ts';

// region use-events
/** 页面不存审批状态，只存读到的事件。刷新之后从头读一遍，就回到原来的样子 */
export function useEvents(agent: ReviewAgent) {
  const [events, setEvents] = useState<readonly AgentEvent[] | null>(null);

  const refresh = useCallback(async () => {
    // 重复读到的事件由投影去掉，这里从头读，写法最简单
    const lists = await Promise.all(agent.runIds.map((runId) => agent.readEvents(runId, 0)));
    setEvents(lists.flat());
  }, [agent]);

  useEffect(() => {
    let stopped = false;
    const read = () => {
      if (!stopped) void refresh().catch(() => {});
    };
    read();
    const unsubscribe = agent.subscribe(read);
    return () => {
      stopped = true;
      unsubscribe();
    };
  }, [agent, refresh]);

  return { events, refresh };
}
// endregion use-events

// region recheck
/** 到期之后多等一秒再读：对过表的钟也有误差，读早了服务端还没写 */
const MARGIN_MS = 1000;
const RETRY_MS = 5000;

/**
 * 通知可能在路上丢掉，页面放在后台时也可能没收到。所以有两个时刻主动再读一次：
 * 最近的一项到期之后（没读到结果就每 5 秒再读），以及页面重新可见的时候。
 */
export function useRecheck(
  refresh: () => Promise<void>,
  clock: Clock,
  expiresAtMs: number | null,
): void {
  // 第几次到点。没有到期时是 -1，时钟每秒在走，这个数不变就不会重新渲染
  const round = useSyncExternalStore(clock.subscribe, () => {
    const late = expiresAtMs === null ? -1 : clock.now() - expiresAtMs - MARGIN_MS;
    return late < 0 ? -1 : Math.floor(late / RETRY_MS);
  });

  useEffect(() => {
    if (round >= 0) void refresh().catch(() => {});
  }, [round, refresh]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);
}
// endregion recheck
