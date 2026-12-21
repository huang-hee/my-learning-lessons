import { createRunKey, makeError, makeEvent } from './index.ts';
console.log(createRunKey({ tenantId: 'acme', idempotencyKey: 'same-1', prompt: '查订单' }));
console.log(makeEvent('run-1', 'req-1', 'run.started', 1, { prompt: '查订单' }));
console.log(makeError('upstream_unavailable', '上游暂时不可用', 'req-1', true));
