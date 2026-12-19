import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { port: { type: 'string', default: '4030' } } });
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('--port 应为 1 至 65535');
}

const origin = `http://127.0.0.1:${port}`;
const signal = AbortSignal.timeout(12_000);
const auth = { Authorization: 'Bearer demo-key' };

async function request(path, { headers, ...options } = {}) {
  const response = await fetch(origin + path, {
    ...options,
    headers: { ...auth, ...headers },
    signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => undefined);
    throw new Error(`HTTP ${response.status}，${body?.error?.message ?? '请先完成当前接口的练习'}`);
  }
  return response;
}

async function createRun(input) {
  const response = await request('/v1/runs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input }),
  });
  return (await response.json()).run;
}

async function* events(path, after) {
  const response = await request(path, {
    headers: after === undefined ? {} : { 'Last-Event-ID': String(after) },
  });
  if (response.body === null) return;
  let pending = '';
  let afterCr = false;
  const dataLines = [];
  // 拆分的是 SSE 帧，不是 fetch 返回的网络块。退出迭代会关闭本次读取。
  for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
    if (text === '') continue;
    // CRLF 可能跨网络块。上一块的 CR 已换行，这一块开头的 LF 不再换行。
    const chunk = afterCr && text.startsWith('\n') ? text.slice(1) : text;
    const lines = (pending + chunk).split(/\r\n|\r|\n/);
    pending = lines.pop();
    afterCr = text.endsWith('\r');
    for (const line of lines) {
      if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
      if (line === '' && dataLines.length !== 0) {
        const data = dataLines.join('\n');
        dataLines.length = 0;
        if (data) yield JSON.parse(data);
      }
    }
  }
}

// #region 断开后补发
async function replay() {
  console.log('第 2 幕　从已读位置继续');
  const { id, status } = await createRun('你好');
  const path = `/v1/runs/${id}/events`;
  let firstSeq;
  for await (const event of events(path)) {
    if (event.type !== 'message.delta') continue;
    firstSeq = event.seq;
    break;
  }
  if (firstSeq === undefined) throw new Error('没有收到模型文字');
  console.log(`创建快照：${status}；读到序号 ${firstSeq} 后断开`);

  const remaining = [];
  for await (const event of events(path, firstSeq)) remaining.push(event);
  const last = remaining.at(-1);
  if (last === undefined) throw new Error('续传没有读到事件');
  console.log(`续传序号：${remaining.map(({ seq }) => seq).join(', ')}`);
  console.log(`最后事件：${last.type}`);
  const response = await request(path, { headers: { 'Last-Event-ID': String(last.seq) } });
  console.log(`游标已到末尾：HTTP ${response.status}`);
}
// #endregion 断开后补发

async function cancel() {
  console.log('第 3 幕　取消等待中的任务');
  const { id } = await createRun('[[scenario:tool-approval]] 记一条笔记');
  const path = `/v1/runs/${id}`;
  let approvalSeq;
  for await (const event of events(`${path}/events`)) {
    if (event.type !== 'tool.approval_required') continue;
    approvalSeq = event.seq;
    break;
  }
  if (approvalSeq === undefined) throw new Error('没有进入等待确认状态');

  const response = await request(`${path}/cancel`, { method: 'POST' });
  const { run } = await response.json();
  console.log(`取消后的状态：${run.status}`);
  for await (const event of events(`${path}/events`, approvalSeq)) {
    console.log(`取消后补发的事件：${event.type}`);
  }
}

try {
  console.log('第 1 幕　服务就绪');
  const health = await request('/healthz');
  console.log(`GET /healthz：HTTP ${health.status}`);
  await replay();
  await cancel();
} catch (error) {
  console.error(
    `演示中止：${error.cause?.code === 'ECONNREFUSED' ? '请先在另一个终端启动服务' : error.message}`,
  );
  process.exitCode = 1;
}
