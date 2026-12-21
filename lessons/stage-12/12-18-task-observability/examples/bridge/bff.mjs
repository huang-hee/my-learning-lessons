import { randomUUID } from 'node:crypto';

const origin = 'http://127.0.0.1:18128';
const token = process.env.TASK_INTERNAL_TOKEN;
if (!token) throw new Error('请设置本地演示用的 TASK_INTERNAL_TOKEN');

const ctx = { tenantId: 'tenant-a', subjectId: 'operator-a' };
const plan = {
  workspaceId: 'workspace-a',
  runId: randomUUID(),
  traceId: '11111111111111111111111111111111',
  title: '上海住宿超标复核',
  description: '每晚 680 元，超过上限 30 元，请补充说明。',
  scenario: 'normal',
};

// #region 内部派发
const headers = {
  'content-type': 'application/json',
  'x-task-token': token,
  'x-edge-context': Buffer.from(JSON.stringify(ctx)).toString('base64url'),
};

async function readJob(response) {
  if (!response.ok) throw new Error(`Go 返回 HTTP ${response.status}`);
  const { job } = await response.json();
  return { code: response.status, job };
}

async function dispatch() {
  const response = await fetch(new URL('/v1/jobs', origin), {
    method: 'POST',
    headers: { ...headers, 'Idempotency-Key': plan.runId },
    body: JSON.stringify(plan),
  });
  return readJob(response);
}
// #endregion 内部派发

const first = await dispatch();
const repeated = await dispatch();
console.log('第 1 幕　Node 两次派发都关联到同一个 Go 任务');
console.log(
  `HTTP ${first.code} → ${repeated.code}；任务相同=${first.job.jobId === repeated.job.jobId}`,
);

// #region 读回历史
const detailUrl = new URL(`/v1/jobs/${encodeURIComponent(plan.runId)}`, origin);
detailUrl.searchParams.set('workspaceId', plan.workspaceId);
const { job } = await readJob(await fetch(detailUrl, { headers }));

const approvedPrefix = [
  { seq: 1, status: 'planning', message: '正在生成工单计划' },
  { seq: 2, status: 'waiting_approval', message: '等待人工审批' },
  { seq: 3, status: 'waiting_approval', message: '审批已通过，等待授权确认' },
];
const history = [
  ...approvedPrefix,
  ...job.events.map((event) => ({ ...event, seq: approvedPrefix.length + event.seq })),
];
const after = 4;
const unread = history.filter((event) => event.seq > after);
// #endregion 读回历史

console.log('第 2 幕　工作台从已确认的序号 4 继续读');
for (const event of unread) console.log(`#${event.seq} ${event.status} attempt=${event.attempt}`);
console.log(`结果=${job.status}；工单=${job.ticketId}；Trace 一致=${job.traceId === plan.traceId}`);
