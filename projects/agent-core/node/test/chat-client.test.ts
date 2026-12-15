import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ModelError, streamChat } from '../src/llm/chat-client.ts';

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  server = createServer((_, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const chunk = { choices: [{ index: 0, delta: { content: '你好' } }] };
    response.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => {
  server.close();
});

describe('请求模型', () => {
  it('onTextDelta 里出的错原样抛出，不归为模型的错误', async () => {
    const failure = new Error('database is locked');
    const promise = streamChat(
      { baseUrl, apiKey: '', model: 'mock', timeoutMs: 5000 },
      {
        messages: [{ role: 'user', content: '你好' }],
        tools: [],
        signal: new AbortController().signal,
        onTextDelta: () => {
          throw failure;
        },
      },
    );
    await expect(promise).rejects.toBe(failure);
    await expect(promise).rejects.not.toBeInstanceOf(ModelError);
  });
});
