/** 每秒 80 片，攒 50 毫秒发布一次：发布几次，文字晚到多久 */

// #region batching
const arrivals = Array.from({ length: 80 }, (_, index) => index * 12.5);

function publish(windowMs: number): { times: number; firstMs: number; worstMs: number } {
  let times = 0;
  let firstMs = -1;
  let worstMs = 0;
  let waiting: number[] = [];
  let lastPublished = -Infinity;
  const flush = (now: number) => {
    times += 1;
    if (firstMs < 0) firstMs = now - arrivals[0]!;
    for (const at of waiting) worstMs = Math.max(worstMs, now - at);
    waiting = [];
    lastPublished = now;
  };
  for (const now of arrivals) {
    // 到这一片之前，窗口已经到期：定时器先把攒着的发出去
    if (waiting.length > 0 && now >= lastPublished + windowMs) flush(lastPublished + windowMs);
    waiting.push(now);
    // 离上次发布已经超过一个窗口（第一片一定满足），不用等
    if (now - lastPublished >= windowMs) flush(now);
  }
  if (waiting.length > 0) flush(lastPublished + windowMs);
  return { times, firstMs, worstMs };
}
// #endregion batching

for (const windowMs of [0, 50, 200]) {
  const { times, firstMs, worstMs } = publish(windowMs);
  console.log(
    `窗口 ${windowMs} 毫秒：一秒发布 ${times} 次，第一片等 ${firstMs} 毫秒，最久的一片等 ${worstMs} 毫秒`,
  );
}
