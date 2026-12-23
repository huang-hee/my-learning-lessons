import { checkReplay, createRunKey, makeError, makeEvent, makeRequestContext } from './index.ts';

const context = makeRequestContext({
  tenantId: 'acme',
  subjectId: 'agent-operator',
  scopes: ['runs:read'],
  requestId: 'req-1',
  credentialExpiresAt: 1893456000,
});
console.log('① 请求上下文', JSON.stringify(context));
console.log('   错误响应', JSON.stringify(makeError('not_found', '找不到运行', context.requestId)));

const request = {
  tenantId: context.tenantId,
  subjectId: context.subjectId,
  idempotencyKey: 'create:1',
  requestHash: 'hash-a',
};
const colleague = { ...request, subjectId: 'agent-reviewer' };
const lookalike = { ...request, subjectId: 'agent-operator:create', idempotencyKey: '1' };
console.log(
  '② 同事用了同名的键，是否各有各的任务键',
  createRunKey(request) !== createRunKey(colleague),
);
console.log(
  '   字段里带冒号，是否各有各的任务键',
  createRunKey(request) !== createRunKey(lookalike),
);
console.log('   原请求重试', checkReplay('hash-a', request));
console.log('   改了输入又用原键', checkReplay('hash-b', request));

const event = makeEvent({
  eventId: 'evt-1',
  eventType: 'run.started',
  seq: 1,
  occurredAt: '2025-01-01T00:00:00Z',
  runId: 'run-1',
  requestId: context.requestId,
  tenantId: context.tenantId,
  data: { prompt: '查订单' },
});
console.log('③ 事件', JSON.stringify(event));
