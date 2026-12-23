import { waitingRun } from '../solution/src/demo.ts';
import type { AgentEvent } from '../solution/src/events.ts';
import { readReviews } from '../solution/src/review.ts';
import type { EventInput } from '../solution/src/server.ts';

const start = Date.UTC(2026, 0, 5, 9);
const note = { title: '差旅住宿标准', content: '住宿每晚最高报销 500 元。' };
const run = waitingRun('run_a', { callId: 'call_1', name: 'save_note', arguments: note }, start);

const reject = (reason?: 'expired'): EventInput => ({
  type: 'tool.approval_resolved',
  data: { call_id: 'call_1', decision: 'reject', arguments: note, ...(reason && { reason }) },
});
const cancel: EventInput = { type: 'run.cancelled', data: {} };
const fail: EventInput = {
  type: 'run.failed',
  data: { error: { code: 'server_restarted', message: '服务重启' } },
};

function read(name: string, ...later: (EventInput | null)[]) {
  const events: AgentEvent[] = [...run];
  later.forEach((input, index) => {
    // null 表示这一条没收到
    if (input) events.push({ ...input, seq: 4 + index, run_id: 'run_a', at: run[0]!.at });
  });
  console.log(`${name} →`, readReviews('run_a', events)[0]!.status);
}

read('刚发出请求');
read('有人拒绝', reject());
read('服务端写入到期', reject('expired'));
read('等待时任务取消', cancel);
read('等待时任务失败', fail);
read('取消之后又到了决定', cancel, reject());
read('第 4 条没收到，第 5 条到了', null, fail);
