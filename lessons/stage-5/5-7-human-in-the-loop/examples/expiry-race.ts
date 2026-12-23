import { waitingRun } from '../solution/src/demo.ts';
import { readReviews } from '../solution/src/review.ts';
import { createServer } from '../solution/src/server.ts';

const start = Date.UTC(2026, 0, 5, 9);
const draft = { title: '住宿报销复核', content: '复核后补充说明。' };
const key = { run_id: 'run_reimburse', call_id: 'call_save_note' };

/** 期限 60 秒。审核人都在第 59.9 秒点下按钮，请求在路上花的时间不同 */
async function clickAt59900(travelMs: number) {
  let now = start + 59_900;
  const { agent } = createServer({
    events: waitingRun(
      key.run_id,
      { callId: key.call_id, name: 'save_note', arguments: draft, expiresInMs: 60_000 },
      start,
    ),
    now: () => now,
    wait: (what) => {
      if (what === 'request') now += travelMs;
      return Promise.resolve();
    },
  });
  const reply = await agent.approve(key, { decision: 'approve', arguments: draft });
  const [review] = readReviews(key.run_id, await agent.readEvents(key.run_id, 0));
  console.log(`请求路上 ${travelMs} ms → 返回 ${reply.status}，结果 ${review?.status}`);
}

await clickAt59900(50);
await clickAt59900(300);
