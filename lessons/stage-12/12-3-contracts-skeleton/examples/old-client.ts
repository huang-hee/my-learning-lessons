// 生产方改了事件，旧客户端会怎样。node examples/old-client.ts
import { validate } from '../dev/validate.ts';
import { eventSchema, readEvent } from '../solution/src/index.ts';

const base = {
  eventId: 'run-1:7',
  eventType: 'tool.completed',
  seq: 7,
  occurredAt: '2030-01-01T00:00:00Z',
  requestId: 'req-1',
  runId: 'run-1',
  tenantId: 'acme',
  data: { call_id: 'call-1', result: { value: 42 } },
};

// region compare
// 两个旧客户端都按版本 1 写的，差别只在 Schema 要不要拒绝多出来的字段
const strict = { ...eventSchema, additionalProperties: false };

const changes = {
  '加了可选字段 region，版本仍是 1': { ...base, version: 1, region: 'cn-east' },
  '把 seq 改成字符串，版本仍是 1': { ...base, version: 1, seq: '7' },
  '把 seq 改成字符串，版本升到 2': { ...base, version: 2, seq: '7' },
};

for (const [name, event] of Object.entries(changes)) {
  const result = readEvent(event, validate);
  console.log(name);
  console.log('  严格的客户端：', validate(strict, event) ?? '照常显示');
  console.log('  宽松的客户端：', result.kind === 'event' ? '照常显示' : result);
}
// endregion compare
