// 同一条事件的三种外形。node examples/three-shapes.ts
import { type CoreEvent, toEnvelope } from '../solution/src/index.ts';

// region shapes
const core: CoreEvent = {
  seq: 7,
  run_id: 'run-1',
  type: 'tool.completed',
  at: '2030-01-01T08:00:00+08:00',
  data: { call_id: 'call-1', result: { value: 42 } },
};

// BFF 查出这次运行是谁、由哪个请求创建的，拼成公共信封
const envelope = toEnvelope(core, { runId: 'run-1', requestId: 'req-1', tenantId: 'acme' });

// 实时网关换成 WebSocket 帧：id 是订阅的编号，不是事件的编号
const { seq, type, at, data } = core;
const frame = { type: 'event', id: 'sub-1', seq, event: type, at, data };
// endregion shapes

console.log('Agent Core 的事件');
console.log(core);
console.log('公共信封');
console.log(envelope);
console.log('实时帧');
console.log(frame);
