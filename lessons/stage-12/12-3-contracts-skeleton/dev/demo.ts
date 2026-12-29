import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as Module from '../solution/src/index.ts';
import { validate } from './validate.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));
const lesson = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

const attempt = (run: () => unknown): string => {
  try {
    return JSON.stringify(run());
  } catch (error) {
    return `抛出异常：${(error as Error).message}`;
  }
};

console.log('第 1 幕：BFF 收到四份请求上下文');
const context = { requestId: 'req-1', tenantId: 'acme', subjectId: 'alice', scopes: ['runs:read'] };
for (const [name, text] of [
  ['合格', JSON.stringify(context)],
  ['scopes 是字符串', JSON.stringify({ ...context, scopes: 'runs:read' })],
  ['少了 subjectId', JSON.stringify({ ...context, subjectId: undefined })],
  ['JSON 只传了一半', JSON.stringify(context).slice(0, 40)],
] as const) {
  console.log(`  ${name}：${attempt(() => lesson.readContext(text, 'req-1', validate))}`);
}

console.log('\n第 2 幕：alice 和 bob 都用了键 order-1');
const db = new DatabaseSync(':memory:');
db.exec(lesson.createTable);
let runs = 0;
const submit = (subjectId: string, input: string) => {
  const requestHash = lesson.requestHash({ sessionId: 's-1', input });
  const submission = { tenantId: 'acme', operation: 'runs.create', key: 'order-1' };
  return attempt(() =>
    lesson.submitOnce(db, { ...submission, subjectId, requestHash }, `run-${++runs}`),
  );
};
console.log(`  alice 提交「导出工资汇总」：${submit('alice', '导出工资汇总')}`);
console.log(`  alice 重发，多了一个空格：${submit('alice', '导出工资汇总 ')}`);
console.log(`  bob 提交「导出工资汇总」：${submit('bob', '导出工资汇总')}`);
console.log(`  alice 用原键提交「删除草稿」：${submit('alice', '删除草稿')}`);
db.close();

console.log('\n第 3 幕：Agent Core 的事件换成公共信封');
const core = {
  seq: 7,
  run_id: 'run-1',
  type: 'tool.completed',
  at: '2030-01-01T08:00:00+08:00',
  data: { call_id: 'call-1', result: { value: 42 } },
};
const owner = { runId: 'run-1', requestId: 'req-1', tenantId: 'acme' };
console.log(`  ${attempt(() => lesson.toEnvelope(core, owner))}`);

console.log('\n第 4 幕：旧客户端收到三种事件');
const event = {
  version: 1,
  eventId: 'run-1:7',
  eventType: 'tool.completed',
  seq: 7,
  occurredAt: '2030-01-01T00:00:00.000Z',
  requestId: 'req-1',
  runId: 'run-1',
  tenantId: 'acme',
  data: { call_id: 'call-1', result: { value: 42 } },
};
for (const [name, value] of [
  ['版本 1，多了 region 字段', { ...event, region: 'cn-east' }],
  ['版本 2，seq 改成了字符串', { ...event, version: 2, seq: '7' }],
  ['版本 1，seq 是字符串', { ...event, seq: '7' }],
] as const) {
  const result = lesson.readEvent(value, validate);
  const detail =
    result.kind === 'event'
      ? `第 ${result.event.seq} 条`
      : result.kind === 'unsupported'
        ? `版本 ${result.version}`
        : result.problem;
  console.log(`  ${name}：${result.kind}，${detail}`);
}
