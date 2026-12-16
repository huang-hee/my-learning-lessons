import { afterEach, test } from 'vitest';
import {
  check,
  checkAll,
  createHarness,
  MODEL_KEY,
  parseLines,
  SECRET_TEXT,
  TOOL_TOKEN,
  within,
  type Harness,
  type LogLine,
} from './support.ts';

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

/** 只看带 sessionId 的日志：它们说得清自己属于哪个请求 */
function sessionLines(parsed: LogLine[]): LogLine[] {
  return parsed.filter((line) => typeof line['sessionId'] === 'string');
}

test('并发请求的日志各带自己的请求编号，请求之外写的日志不带编号也不报错', async () => {
  harness = await createHarness();
  const h = harness;
  // 两个请求都走到「读历史」时才一起往下走：保证它们真的同时在处理
  let arrived = 0;
  let release!: () => void;
  const bothArrived = new Promise<void>((resolve) => (release = resolve));
  h.pause.step = 'db.loadHistory';
  h.pause.hook = () => {
    arrived += 1;
    if (arrived === 2) release();
    return bothArrived;
  };
  const requests = Promise.all([
    h.reply({ session: 'ses_a', requestId: 'req-a' }),
    h.reply({ session: 'ses_b', requestId: 'req-b' }),
  ]);
  if (!(await within(bothArrived, 5000))) release();
  const responses = await requests;
  check(
    responses.every((r) => r.status === 200),
    '两个请求应该都成功，才能检查日志。',
    '两个都是 200',
    responses.map((r) => r.status).join('、'),
  );
  h.pause.step = undefined;

  const problems: string[] = [];
  const expected: Record<string, string> = { ses_a: 'req-a', ses_b: 'req-b' };
  const during = sessionLines(parseLines(h.lines).parsed);
  for (const line of during) {
    const want = expected[line['sessionId'] as string];
    if (line.reqId !== want) {
      problems.push(
        `会话 ${String(line['sessionId'])} 的「${line.msg}」带的 reqId 是 ${JSON.stringify(line.reqId)}，应该是 ${want}`,
      );
    }
  }
  if (!during.some((line) => line.msg === '读取历史消息')) {
    problems.push('没有找到 fakes.ts 里数据库写的「读取历史消息」日志');
  }

  // 请求都结束了，再在请求之外读一次历史：比如启动时预热、定时任务
  const before = h.lines.length;
  try {
    await h.db.loadHistory('ses_outside');
  } catch (thrown) {
    problems.push(
      `在请求之外调用数据库时抛出了异常：${thrown instanceof Error ? thrown.message : String(thrown)}`,
    );
  }
  const outside = parseLines(h.lines.slice(before)).parsed.find(
    (line) => line['sessionId'] === 'ses_outside',
  );
  if (outside === undefined) problems.push('在请求之外调用数据库时没有写出日志');
  else if (outside.reqId !== undefined) {
    problems.push(
      `在请求之外写的日志带着 reqId ${JSON.stringify(outside.reqId)}：它不属于任何请求，这是上一个请求留下的`,
    );
  }
  checkAll(problems, '每条日志的 reqId 是产生它的那个请求的；请求之外的日志没有 reqId，也不抛异常');
});

test('日志每行是合法的 JSON，密钥和消息正文被遮住，其余字段照常输出', async () => {
  harness = await createHarness();
  const h = harness;
  const response = await h.reply({ session: 'ses_secret', content: SECRET_TEXT });
  check(response.status === 200, '请求应该成功，才能检查日志。', '200', String(response.status));

  const problems: string[] = [];
  const { parsed, broken } = parseLines(h.lines);
  if (broken.length > 0)
    problems.push(`有 ${broken.length} 行不是 JSON 对象，第一行是：${broken[0]}`);
  const leaks: [string, string][] = [
    [MODEL_KEY, '模型的密钥'],
    [TOOL_TOKEN, '工具服务的密钥'],
    [SECRET_TEXT, '用户发来的消息正文'],
  ];
  for (const [secret, what] of leaks) {
    const line = h.lines.find((l) => l.includes(secret));
    if (line !== undefined) {
      const msg = (parseLines([line]).parsed[0]?.msg ?? '').toString();
      problems.push(`${what}出现在了日志「${msg}」里`);
    }
  }
  const find = (msg: string) => parsed.find((line) => line.msg === msg);
  const model = find('调用模型')?.['model'] as Record<string, unknown> | undefined;
  if (model?.['name'] !== 'fake-model') problems.push('「调用模型」那行的 model.name 不见了');
  const tool = find('调用工具')?.['tool'] as { name?: unknown; headers?: Record<string, unknown> };
  if (tool?.name !== 'search') problems.push('「调用工具」那行的 tool.name 不见了');
  if (tool?.headers?.['content-type'] === undefined) {
    problems.push('「调用工具」那行的 tool.headers 里只该遮住 authorization，content-type 不见了');
  }
  const message = find('收到消息')?.['message'] as Record<string, unknown> | undefined;
  if (message?.['role'] !== 'user') problems.push('「收到消息」那行的 message.role 不见了');
  const reply = find('回复完成')?.['reply'] as Record<string, unknown> | undefined;
  if (typeof reply?.['chars'] !== 'number') problems.push('「回复完成」那行的 reply.chars 不见了');
  checkAll(problems, '每行都是 JSON；密钥、消息和回复的正文被遮住；其余字段照常输出');
});
