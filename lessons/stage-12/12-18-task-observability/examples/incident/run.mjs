// 故障演练：批准工单时 Go 执行器没在运行，从页面上的一句话查到原因，恢复后确认任务自己接着做完。
// 只能在 macOS 和 Linux 上运行。
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { logs, startServices } from './services.mjs';

rmSync(logs, { recursive: true, force: true });
const services = await startServices();
const { call } = services;

async function waitTask(runId, done) {
  for (let i = 0; i < 300; i += 1) {
    const { task } = await call(`/v1/tasks/${runId}`);
    if (done(task)) return task;
    await sleep(100);
  }
  throw new Error('任务没有走到预期的阶段');
}

// #region 按追踪 ID 查日志
/** 从两个服务的日志里挑出同一条链路的行，按时间排好。 */
function trace(traceId) {
  return ['bff', 'go']
    .flatMap((service) =>
      readFileSync(join(logs, `${service}.log`), 'utf8')
        .split('\n')
        .filter((line) => line.includes(`"traceId":"${traceId}"`))
        .map((line) => ({ service, ...JSON.parse(line) })),
    )
    .sort((a, b) => a.time.localeCompare(b.time));
}
// #endregion 按追踪 ID 查日志

function show(lines) {
  for (const { service, level, msg, status, attempt, reason } of lines) {
    const detail = [status, attempt && `第 ${attempt} 次尝试`, reason].filter(Boolean).join('，');
    console.log(`  ${service.padEnd(3)} ${level.padEnd(5)} ${msg}${detail && `（${detail}）`}`);
  }
}

try {
  const { workspace } = await call('/v1/workspaces', { method: 'POST', body: { name: '差旅' } });
  const traceId = randomBytes(16).toString('hex');
  // #region 演练
  await services.stopRunner();
  const { task: plan } = await call('/v1/tasks', {
    method: 'POST',
    key: randomUUID(),
    traceparent: `00-${traceId}-${randomBytes(8).toString('hex')}-01`,
    body: {
      workspaceId: workspace.id,
      title: '上海住宿超标复核',
      description: '每晚 680 元，超过上限 30 元，请补充说明。',
      scenario: 'timeout_once',
    },
  });
  await waitTask(plan.runId, (task) => task.status === 'waiting_approval');
  await call(`/v1/tasks/${plan.runId}/decision`, { method: 'POST', body: { decision: 'approve' } });

  console.log('第 1 步　页面上只看到这一句');
  const stuck = await waitTask(plan.runId, (task) => task.message.includes('等待派发'));
  console.log(`  ${stuck.message}；jobId=${stuck.jobId}`);

  console.log('第 2 步　复制追踪 ID，到日志里查');
  show(trace(stuck.traceId));

  console.log('第 3 步　启动 Go 执行器，不重新提交');
  await services.startRunner();
  const done = await waitTask(plan.runId, (task) => task.status === 'succeeded');
  show(trace(done.traceId));

  console.log('第 4 步　核对结果');
  const { events } = await call(`/v1/tasks/${plan.runId}/events?after=0`);
  console.log(`  工单已创建=${done.ticketId !== null}；追踪 ID 没变=${done.traceId === traceId}`);
  console.log(`  页面时间线：${events.map((event) => `${event.seq} ${event.status}`).join('，')}`);
  // #endregion 演练
  console.log(`\n追踪 ID：${traceId}`);
} finally {
  await services.close();
}
