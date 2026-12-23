import { sendDecision } from '../solution/src/decision.ts';
import { waitingRun } from '../solution/src/demo.ts';
import { createServer } from '../solution/src/server.ts';

const draft = { title: '差旅住宿标准', content: '住宿每晚最高报销 650 元。' };
const key = { run_id: 'run_travel', call_id: 'call_save_note' };

async function lose(what: 'request' | 'response', eventsReadable = true) {
  const { agent, requests, loseNext } = createServer({
    events: waitingRun(
      'run_travel',
      { callId: 'call_save_note', name: 'save_note', arguments: draft },
      Date.now(),
    ),
    now: () => Date.now(),
    wait: () => Promise.resolve(),
  });
  loseNext(what);
  const readEvents = eventsReadable
    ? agent.readEvents
    : () => Promise.reject(new TypeError('连接中断'));
  const { message } = await sendDecision({ ...agent, readEvents }, key, {
    decision: 'approve',
    arguments: draft,
  });
  console.log('   告诉审核人：', message ?? '（没有提示，页面显示已生效的结果）');
  console.log('   发出请求：', requests.length, '次');
}

console.log('① 请求没送到');
await lose('request');
console.log('② 送到了，响应没回来');
await lose('response');
console.log('③ 响应没回来，事件也读不到');
await lose('response', false);
