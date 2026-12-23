import { serverClock } from '../solution/src/clock.ts';
import { elapsed } from '../solution/src/model.ts';

// region skew
// 服务器 08:00:00.600 发出 tool.requested，浏览器的系统时间却慢了 3 分钟
const requestedAt = Date.parse('2026-01-01T08:00:00.600Z');
const browserNow = () => requestedAt - 180_000 + passed;
let passed = 0;
const span = { status: 'requested', startedAtMs: requestedAt, endedAtMs: null };

const clock = serverClock(requestedAt, () => passed);
const stop = clock.subscribe(() => {
  console.log(
    `过了 ${passed} ms：用 Date.now() 算 ${elapsed(span, browserNow())} ms，对过表的钟 ${elapsed(span, clock.now())} ms`,
  );
  if (passed >= 3000) stop();
  passed += 1000;
});
passed = 1000;
// endregion skew
