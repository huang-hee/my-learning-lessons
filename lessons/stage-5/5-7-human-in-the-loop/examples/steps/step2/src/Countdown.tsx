// 确认的期限。这个文件是现成的，练习里不用改。
import { useSyncExternalStore, type ReactElement } from 'react';
import type { Clock } from './clock.ts';
import type { Review } from './contracts.ts';

/** 按服务端的时间，这次确认是不是已经到期。到期之后结果由服务端写，页面只负责不再提交 */
export function useDue(review: Review, clock: Clock): boolean {
  const { expiresAtMs } = review;
  return useSyncExternalStore(
    clock.subscribe,
    () => expiresAtMs !== null && clock.now() >= expiresAtMs,
  );
}

export function Countdown({
  review,
  clock,
}: {
  review: Review;
  clock: Clock;
}): ReactElement | null {
  const { expiresAtMs } = review;
  const left = useSyncExternalStore(clock.subscribe, () =>
    expiresAtMs === null ? null : Math.max(0, Math.ceil((expiresAtMs - clock.now()) / 1000)),
  );
  if (left === null) return null;
  if (left === 0) return <p className="hint">已经到期，等待服务端写入结果。</p>;
  const text = left >= 60 ? `${Math.floor(left / 60)} 分 ${left % 60} 秒` : `${left} 秒`;
  return <p className="hint">还剩 {text}，到期按拒绝处理。</p>;
}
