import { describe, expect, it } from 'vitest';
import {
  expectContiguous,
  expectSingleTerminalAtEnd,
  ofType,
  readUntilClosed,
} from '../src/harness/events.ts';
import { chunk, DONE, rawStream, runToEnd, scenario, useTarget } from '../src/harness/fixtures.ts';

const fixture = useTarget();

const TEXT = '你好，世界 👋';
const GREETING = [chunk({ role: 'assistant', content: '你好' }), chunk({ content: '，世界 👋' })];
const STOP = [chunk({}, 'stop'), DONE];

/** 断言任务以 llm_error 失败，已经收到的文字照常推送、但不写入会话。 */
async function expectLlmError(input: string, delivered: string) {
  const api = fixture().api;
  const { run, events } = await runToEnd(api, input);
  expect(run).toMatchObject({ status: 'failed', output: null, error: { code: 'llm_error' } });
  expectSingleTerminalAtEnd(events);
  const text = ofType(events, 'message.delta').map((event) => event.data.delta);
  expect(text.join('')).toBe(delivered);
  expect(ofType(events, 'message.completed')).toHaveLength(0);
  const messages = await api.messages(run.session_id);
  expect(messages.map((message) => message.role)).toEqual(['user']);
}

async function expectReply(input: string, output: string) {
  const { run, events } = await runToEnd(fixture().api, input);
  expect(run, `任务的错误：${JSON.stringify(run.error)}`).toMatchObject({
    status: 'completed',
    output,
  });
  expectContiguous(events);
  return { run, events };
}

describe('第 4 步 执行器：解析模型的流', () => {
  it('输出到一半收到 error 分片：任务 failed（llm_error），不把截断的文字当成完整回复', async () => {
    const error = { error: { message: 'overloaded', type: 'server_error' } };
    await expectLlmError(rawStream([GREETING[0], error, DONE]), '你好');
  });

  it.each(['text/html', 'application/json'])(
    '状态码是 200、Content-Type 是 %s：任务 failed（llm_error）',
    async (contentType) => {
      await expectLlmError(rawStream([...GREETING, ...STOP], { contentType }), '');
    },
  );

  it.each([
    ['不是 JSON', 'not json'],
    ['不是对象', '[]'],
    ['choices 不是数组', { choices: 'x' }],
  ])('分片无法解析（%s）：任务 failed（llm_error）', async (_, frame) => {
    await expectLlmError(rawStream([GREETING[0], frame, ...STOP]), '你好');
  });

  it('单个事件超过 1 MiB：任务 failed（llm_error）；没有超过时正常完成', async () => {
    await expectLlmError(scenario('long-text', '{"chunks":1,"size":1048577}'), '');
    await expectReply(scenario('long-text', '{"chunks":1,"size":900000}'), 'x'.repeat(900_000));
  });

  it('一次回复的文字合计超过 4 MiB：任务 failed（llm_error）', async () => {
    const input = scenario('long-text', '{"chunks":5,"size":900000}');
    const { run } = await runToEnd(fixture().api, input);
    expect(run).toMatchObject({ status: 'failed', error: { code: 'llm_error' } });
  });

  it('跳过 choices 缺失、为 null、为空数组的分片和不认识的字段', async () => {
    const odd = [{ usage: { total_tokens: 1 } }, { choices: null }, { choices: [] }, { x: 1 }];
    const frames = [...odd, GREETING[0], ...odd, GREETING[1], ...odd, ...STOP];
    await expectReply(rawStream(frames), TEXT);
  });

  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
    ['CR', '\r'],
  ])('行结束符是 %s，数据逐字节到达：汉字和表情不会被切坏', async (_, eol) => {
    await expectReply(rawStream([...GREETING, ...STOP], { eol, sliceBytes: 1 }), TEXT);
  });

  it('因为长度上限停下时任务仍算完成，run.completed 带 truncated: true；正常停下时不带', async () => {
    const cut = await expectReply(rawStream([...GREETING, chunk({}, 'length'), DONE]), TEXT);
    expect(cut.events.at(-1)?.data).toEqual({ output: TEXT, truncated: true });
    const normal = await expectReply(rawStream([...GREETING, ...STOP]), TEXT);
    expect(normal.events.at(-1)?.data).toEqual({ output: TEXT });
  });

  it('模型没有给出任何文字：任务完成，output 为空字符串，没有 message 事件和 assistant 消息', async () => {
    const { run, events } = await expectReply(
      rawStream([chunk({ role: 'assistant', content: '' }), ...STOP]),
      '',
    );
    expect(events.map((event) => event.type)).toEqual(['run.started', 'run.completed']);
    const messages = await fixture().api.messages(run.session_id);
    expect(messages.map((message) => message.role)).toEqual(['user']);
  });

  it('一个表情的两半落在两个分片里：任务照常完成，后面的文字不丢', async () => {
    const half = (escape: string) => `{"choices":[{"index":0,"delta":{"content":"${escape}"}}]}`;
    const { run, events } = await runToEnd(
      fixture().api,
      rawStream([half('a\\ud83d'), half('\\ude00b'), ...STOP]),
    );
    expect(run.status, `任务的错误：${JSON.stringify(run.error)}`).toBe('completed');
    expect(run.output).toMatch(/^a.+b$/u);
    const deltas = events.filter((event) => event.type === 'message.delta');
    expect(deltas.map((event) => event.data.delta).join('')).toBe(run.output);
    // JavaScript 能把两个半边拼回去，其他语言的客户端可能连这条事件都解析不了
    for (const { data } of deltas) expect(String(data.delta).isWellFormed()).toBe(true);
    // 补发的内容和实时推送的一样
    const replayed = await readUntilClosed(await fixture().api.openEvents(run.id));
    expect(replayed).toEqual(events);
  });
});
