import { closeHttp, startHttp } from './http.ts';
import { createDesk } from './index.ts';
import type { Actor } from './contract.ts';

const { url, server } = await startHttp(createDesk());

async function call(label: string, actor: Actor, path: string, body?: object, method = 'POST') {
  const response = await fetch(url + path, {
    method,
    headers: { 'x-demo-actor': actor, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const result: Record<string, unknown> = (await response.json()) as Record<string, unknown>;
  console.log(`${label} HTTP ${response.status} ${JSON.stringify(result)}`);
  return result;
}

function reviewId(result: Record<string, unknown>): string {
  return typeof result.id === 'string' ? result.id : 'missing-draft';
}

try {
  console.log('第 1 幕 · 提交试点样本（金额和请求均为合成数据）');
  const eligible = await call('S1｜边界内', 'clerk', '/checks', {
    subject: 'lodging',
    nightlyYuan: 650,
  });
  await call('S2｜超标', 'clerk', '/checks', { subject: 'lodging', nightlyYuan: 651 });
  await call('S3｜例外', 'clerk', '/checks', {
    subject: 'lodging',
    nightlyYuan: 600,
    exception: true,
  });
  await call('S4｜缺金额', 'clerk', '/checks', { subject: 'lodging' });
  await call('S5｜跨场景', 'clerk', '/checks', { subject: 'reimbursement' });
  await call('S6｜越权', 'visitor', '/checks', { subject: 'lodging', nightlyYuan: 600 });

  console.log('\n第 2 幕 · 人工操作与重复提交');
  const decisionPath = `/reviews/${reviewId(eligible)}/decision`;
  await call('D1｜经办人审批', 'clerk', decisionPath, { decision: 'approve' });
  await call('D2｜审核人批准', 'reviewer', decisionPath, { decision: 'approve' });
  await call('D3｜重试同一决定', 'reviewer', decisionPath, { decision: 'approve' });
  await call('D4｜尝试改为拒绝', 'reviewer', decisionPath, { decision: 'reject' });

  console.log('\n第 3 幕 · 拦截坏候选，切换并恢复');
  const request = { subject: 'lodging', nightlyYuan: 640 };
  const before = await call('R1｜旧发布留一份待审', 'clerk', '/checks', request);
  await call('R2｜门禁拦截', 'owner', '/promote', { releaseId: 'bad-quote' });
  await call('R3｜核对当前发布', 'owner', '/active', undefined, 'GET');
  await call('R4｜切到下一发布', 'owner', '/promote', { releaseId: 'pilot-b' });
  const during = await call('R5｜新发布留一份待审', 'clerk', '/checks', request);
  await call('R6｜回退到前一发布', 'owner', '/rollback');
  await call('R7｜旧同名发布草稿失效', 'reviewer', `/reviews/${reviewId(before)}/decision`, {
    decision: 'approve',
  });
  await call('R8｜被回退发布的草稿失效', 'reviewer', `/reviews/${reviewId(during)}/decision`, {
    decision: 'approve',
  });
  const after = await call('R9｜用回退后发布重新核对', 'clerk', '/checks', request);
  await call('R10｜重新确认', 'reviewer', `/reviews/${reviewId(after)}/decision`, {
    decision: 'approve',
  });
  await call('R11｜回看流水', 'owner', '/audit', undefined, 'GET');
} finally {
  await closeHttp(server);
}
