/* global document, location */
// 示例页的客户端：换票据、连网关、订阅会话和任务；收到 resync_required 就按 last_seq 重新订阅；断线后重连并续传。
// 浏览器里不放密钥：票据和发起任务都经示例页的服务器（dev/demo.ts）转给网关，密钥只在服务器那边。

const $ = (id) => document.getElementById(id);
/** 这个窗口的编号：示例页服务器按它决定要不要给这条连接「限速」 */
const windowId = crypto.randomUUID();
/** 每个订阅的主题和已经收到的最后序号；重连、重新订阅都靠它续上 */
const subscriptions = new Map();
const runs = new Map();
let socket = null;
let sessionId = null;
let retry = 0;

function log(text, className) {
  const line = document.createElement('div');
  line.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
  if (className !== undefined) line.className = className;
  $('log').append(line);
  $('log').scrollTop = $('log').scrollHeight;
}

// region 订阅
function subscribe(id, topic) {
  const lastSeq = subscriptions.get(id)?.lastSeq ?? 0;
  subscriptions.set(id, { topic, lastSeq });
  socket?.send(JSON.stringify({ type: 'subscribe', id, topic, last_seq: lastSeq }));
}

function onMessage(message) {
  const sub = subscriptions.get(message.id);
  switch (message.type) {
    case 'event':
      if (sub === undefined || message.seq !== sub.lastSeq + 1) return;
      sub.lastSeq = message.seq;
      if (message.event === 'run.created') {
        subscribe(`run-${message.seq}`, `run:${message.data.run_id}`);
        runs.set(`run-${message.seq}`, {
          input: message.data.input,
          seq: 0,
          chars: 0,
          state: '进行中',
        });
      } else if (runs.has(message.id)) {
        const run = runs.get(message.id);
        run.seq = message.seq;
        if (message.event === 'message.delta') run.chars += message.data.delta.length;
      }
      renderRuns();
      return;
    case 'resync_required':
      // 落后太多，网关结束了这个订阅：带上最后收到的序号重新订阅，网关会补齐
      log(`${message.id}：resync_required，last_seq ${message.last_seq}，重新订阅`, 'resync');
      subscribe(message.id, sub.topic);
      return;
    case 'unsubscribed':
      log(`${message.id}：unsubscribed（${message.reason}），last_seq ${message.last_seq}`);
      if (runs.has(message.id) && message.reason === 'ended') runs.get(message.id).state = '已结束';
      subscriptions.delete(message.id);
      renderRuns();
      return;
    case 'presence':
      $('presence').textContent = String(message.count);
      return;
    case 'subscribed':
      log(`${message.id}：subscribed ${message.topic}，从 ${message.last_seq} 之后开始`);
      return;
    case 'error':
      log(`error ${message.code}：${message.message}`);
      return;
  }
}

function renderRuns() {
  $('runs').replaceChildren(
    ...[...runs].map(([id, run]) => {
      const line = document.createElement('div');
      line.textContent = `${id}「${run.input}」 已收到序号 ${run.seq}，${run.chars} 个字，${run.state}`;
      return line;
    }),
  );
}
// endregion 订阅

// region 连接
async function connect() {
  $('state').textContent = '连接中';
  const response = await fetch('/demo/ticket', { method: 'POST' });
  const { ticket } = await response.json();
  socket = new WebSocket(`ws://${location.host}/v1/ws?ticket=${ticket}&window=${windowId}`);
  const heartbeat = setInterval(() => socket.send(JSON.stringify({ type: 'ping' })), 15000);
  socket.onopen = () => {
    retry = 0;
    $('state').textContent = '已连接';
    // 第一次连上时订阅会话；重连后把原来的订阅都按记下的序号重新订阅一遍
    if (!subscriptions.has('session')) {
      subscriptions.set('session', { topic: `session:${sessionId}`, lastSeq: 0 });
    }
    for (const [id, { topic }] of subscriptions) subscribe(id, topic);
  };
  socket.onmessage = (event) => onMessage(JSON.parse(event.data));
  socket.onclose = (event) => {
    clearInterval(heartbeat);
    $('state').textContent = `已断开（关闭码 ${event.code}），重连中`;
    retry += 1;
    setTimeout(connect, Math.min(10000, 500 * 2 ** retry) * Math.random());
  };
}
// endregion 连接

$('start').onclick = () =>
  fetch('/demo/runs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ input: '讲一个长故事', session_id: sessionId }),
  }).then(async (response) => {
    if (response.status === 409) log('上一个任务还没结束，等它结束再发起');
    else if (!response.ok) log(`发起任务失败：${response.status} ${await response.text()}`);
  });

$('slow').onchange = (event) =>
  fetch(`/demo/throttle?window=${windowId}&on=${event.target.checked ? 1 : 0}`, { method: 'POST' });

sessionId = (await (await fetch('/demo/session')).json()).session_id;
$('session').textContent = sessionId;
await connect();
