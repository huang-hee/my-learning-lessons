import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import type { Api } from '../src/harness/api.ts';
import {
  modelRequests,
  runToEnd,
  scenario,
  startForThisTest,
  useTarget,
  type ModelMessage,
} from '../src/harness/fixtures.ts';
import { toolArgumentsSchema } from '../src/harness/spec.ts';

const fixture = useTarget();
const configured = useTarget({ env: { LLM_MODEL: 'other-model', LLM_API_KEY: 'llm-secret' } });

/** 去掉开头可选的 system 消息：规格允许有，不约定内容。 */
function conversation(messages: ModelMessage[]): ModelMessage[] {
  return messages[0]?.role === 'system' ? messages.slice(1) : messages;
}

async function requestOf(api: Api, name: string, sessionId?: string) {
  const marker = randomUUID();
  const input = scenario(name, marker);
  const { run } = await runToEnd(api, input, { sessionId });
  const recorded = await modelRequests(marker);
  expect(recorded.requests.length, '模拟模型应收到这个任务的请求').toBeGreaterThan(0);
  return { ...recorded, run, input };
}

describe('第 4 步 执行器：发给模型的请求', () => {
  it('模型名取 LLM_MODEL；LLM_API_KEY 非空时带 Authorization: Bearer，为空时不带', async () => {
    const custom = await requestOf(configured().api, 'default');
    expect(custom.requests[0]?.model).toBe('other-model');
    expect(custom.authorizations[0]).toBe('Bearer llm-secret');
    const plain = await requestOf(fixture().api, 'default');
    expect(plain.requests[0]?.model).toBe('mock');
    expect(plain.authorizations[0], '密钥为空时不应带 Authorization').toBeNull();
  });

  it('工具的参数 Schema 和规格逐字段相等，并带有说明', async () => {
    const { requests } = await requestOf(fixture().api, 'default');
    const tools = requests[0]?.tools ?? [];
    for (const name of ['calculator', 'save_note', 'slow_task']) {
      const tool = tools.find((item) => item.function?.name === name);
      expect(tool?.type).toBe('function');
      expect(tool?.function?.parameters, `${name} 的参数 Schema`).toEqual(
        toolArgumentsSchema(name),
      );
      expect(tool?.function?.description ?? '', `${name} 的说明`).not.toBe('');
    }
  });

  it('同一会话的下一个任务带上此前每个任务的 user、assistant 消息，再加本次输入', async () => {
    const api = fixture().api;
    const first = await requestOf(api, 'default');
    const sessionId = first.run.session_id;
    const second = await requestOf(api, 'default', sessionId);
    const third = await requestOf(api, 'default', sessionId);
    expect(conversation(third.requests[0]?.messages ?? [])).toEqual([
      { role: 'user', content: first.input },
      { role: 'assistant', content: first.run.output },
      { role: 'user', content: second.input },
      { role: 'assistant', content: second.run.output },
      { role: 'user', content: third.input },
    ]);
  });

  it('上一个任务失败后，它没有输出完的回复不写入会话，也不会带给模型', async () => {
    const api = fixture().api;
    const failed = await requestOf(api, 'stream-cut');
    expect(failed.run.status).toBe('failed');
    const next = await requestOf(api, 'default', failed.run.session_id);
    expect(next.run.status).toBe('completed');
    expect(conversation(next.requests[0]?.messages ?? [])).toEqual([
      { role: 'user', content: failed.input },
      { role: 'user', content: next.input },
    ]);
  });

  it('同一会话连续 5 个任务：会话消息一条不少，顺序和归属都对', async () => {
    const api = fixture().api;
    let sessionId: string | undefined;
    const expected: unknown[] = [];
    for (let index = 0; index < 5; index += 1) {
      const input = scenario('default', `第 ${index} 个`);
      const { run } = await runToEnd(api, input, { sessionId });
      sessionId = run.session_id;
      expected.push(
        { role: 'user', content: input, run_id: run.id },
        { role: 'assistant', content: run.output, run_id: run.id },
      );
    }
    const messages = await api.messages(sessionId!);
    expect(messages.map(({ role, content, run_id }) => ({ role, content, run_id }))).toEqual(
      expected,
    );
  });

  it('环境里有代理变量时，模型请求仍然直接发往 LLM_BASE_URL', async ({ onTestFinished }) => {
    const seen: string[] = [];
    const proxy = createServer((request, response) => {
      seen.push(`${request.method} ${request.url}`);
      response.writeHead(502).end();
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    onTestFinished(() => {
      proxy.closeAllConnections();
      proxy.close();
    });
    const address = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    const names = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy'];
    const env = Object.fromEntries([...names, 'all_proxy'].map((name) => [name, address]));
    const { api } = await startForThisTest(onTestFinished, { env });
    const { run } = await runToEnd(api, scenario('default'));
    expect(seen, '不应有请求发到代理').toEqual([]);
    expect(run.status).toBe('completed');
  });
});

describe('第 5 步 工具：工具结果交给模型', () => {
  it('下一步的请求带上本次回复的 tool_calls 和对应的工具结果，内容与会话消息相同', async () => {
    const api = fixture().api;
    const { requests, run, input } = await requestOf(api, 'tool-auto');
    expect(requests).toHaveLength(2);
    const [user, assistant, tool, ...rest] = conversation(requests[1]!.messages);
    expect(rest).toEqual([]);
    expect(user).toEqual({ role: 'user', content: input });
    expect(assistant?.role).toBe('assistant');
    expect(assistant?.tool_calls).toHaveLength(1);
    const call = assistant!.tool_calls![0]!;
    expect(call.id, '回传模型给的 id').toBe('call_mock_1_0');
    expect(call.function.name).toBe('calculator');
    expect(JSON.parse(call.function.arguments)).toEqual({ expression: '1+2' });
    const saved = (await api.messages(run.session_id)).find((message) => message.role === 'tool');
    expect(tool).toMatchObject({ role: 'tool', tool_call_id: call.id, content: saved?.content });
  });

  it('此前任务的工具调用和工具结果不带给模型', async () => {
    const api = fixture().api;
    const first = await requestOf(api, 'tool-auto');
    const next = await requestOf(api, 'default', first.run.session_id);
    expect(conversation(next.requests[0]?.messages ?? [])).toEqual([
      { role: 'user', content: first.input },
      { role: 'assistant', content: first.run.output },
      { role: 'user', content: next.input },
    ]);
  });

  it('超过步数上限时，模型一共只收到 8 次请求', async () => {
    const { requests } = await requestOf(fixture().api, 'tool-loop');
    expect(requests).toHaveLength(8);
  });
});
