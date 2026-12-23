// 记录有缺口时去补取。这个文件是现成的，练习里不用改。
import { useEffect, useEffectEvent, useState } from 'react';

// region refill
/** 每次等多久。前三次等完去补取，最后一次等完还没补上就放弃 */
const WAITS = [1000, 2000, 4000, 8000];

/**
 * gap 标识现在的缺口，没有缺口时是 null。返回 true 表示补不上了。
 * 补上一段、缺口往后移了，标识就会变，重新开始计次。
 * refill 直接抛出异常，和返回的 Promise 失败一样，都算这一次没补上。
 */
export function useRefill(gap: string | null, refill: () => void | Promise<void>): boolean {
  const [lostGap, setLostGap] = useState<string | null>(null);
  // async 函数里抛出的异常也变成 Promise 失败，两种失败在同一处接住
  const refillNow = useEffectEvent(async () => refill());

  useEffect(() => {
    if (gap === null) return;
    let timer: ReturnType<typeof setTimeout>;
    function wait(round: number) {
      timer = setTimeout(() => {
        if (round === WAITS.length - 1) return setLostGap(gap);
        refillNow().catch(() => {});
        wait(round + 1);
      }, WAITS[round]);
    }
    wait(0);
    return () => clearTimeout(timer);
  }, [gap]);

  return gap !== null && gap === lostGap;
}
// endregion refill
