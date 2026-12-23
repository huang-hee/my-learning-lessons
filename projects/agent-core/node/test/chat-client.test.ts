import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ModelError, streamChat } from '../src/llm/chat-client.ts';

let server: Server;
let baseUrl: string;

const HELLO = { choices: [{ index: 0, delta: { content: '你好' } }] };
const DEFAULT_REPLY = {
  contentType: 'text/event-stream',
  body: `data: ${JSON.stringify(HELLO)}\n\ndata: [DONE]\n\n`,
};
let reply = DEFAULT_REPLY;

beforeEach(() => {
  reply = DEFAULT_REPLY;
});

beforeAll(async () => {
  server = createServer((_, response) => {
    response.writeHead(200, { 'Content-Type': reply.contentType });
    response.end(reply.body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => {
  server.close();
});

function chat(onTextDelta: (delta: string) => void = () => undefined) {
  return streamChat(
    { baseUrl, apiKey: '', model: 'mock', timeoutMs: 5000 },
    {
      messages: [{ role: 'user', content: '你好' }],
      tools: [],
      signal: new AbortController().signal,
      onTextDelta,
    },
  );
}

describe('请求模型', () => {
  it('onTextDelta 里出的错原样抛出，不归为模型的错误', async () => {
    const failure = new Error('database is locked');
    const promise = chat(() => {
      throw failure;
    });
    await expect(promise).rejects.toBe(failure);
    await expect(promise).rejects.not.toBeInstanceOf(ModelError);
  });

  it.each([
    ['中途报错', 'text/event-stream', '{"error":{"message":"overloaded"}}', /overloaded/],
    ['分片不是对象', 'text/event-stream', '[]', /不是 JSON 对象/],
    ['choices 不是数组', 'text/event-stream', '{"choices":{}}', /choices 不是数组/],
    ['返回的是网页', 'text/html', '{}', /text\/html/],
  ])('%s：归为 llm_error，不当成正常结束', async (_name, contentType, data, message) => {
    reply = { contentType, body: `data: ${data}\n\ndata: [DONE]\n\n` };
    await expect(chat()).rejects.toMatchObject({
      code: 'llm_error',
      message: expect.stringMatching(message) as unknown,
    });
  });

  it('回复总长度超过上限时停止接收', async () => {
    const chunk = { choices: [{ index: 0, delta: { content: 'x'.repeat(900_000) } }] };
    reply = { ...reply, body: `data: ${JSON.stringify(chunk)}\n\n`.repeat(5) };
    await expect(chat()).rejects.toMatchObject({ code: 'llm_error', message: '模型的回复过大' });
  });

  it('因为长度上限停下时 truncated 为 true', async () => {
    const chunk = {
      choices: [{ index: 0, delta: { content: '写到一' }, finish_reason: 'length' }],
    };
    reply = { ...reply, body: `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n` };
    expect(await chat()).toEqual({ content: '写到一', toolCalls: [], truncated: true });
  });
});
