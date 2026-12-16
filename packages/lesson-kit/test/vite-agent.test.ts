import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { startMockLlm, type MockLlmServer } from '@mll/mock-llm';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agentBackend, startAgentBackend } from '../src/vite-agent/index.ts';

let llm: MockLlmServer;
beforeAll(async () => {
  llm = await startMockLlm();
});
afterAll(async () => {
  await llm.close();
});

/** 后端的临时数据目录 */
function backendDirs(): string[] {
  return readdirSync(tmpdir()).filter((name) => name.startsWith('agent-backend-'));
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(condition: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('等待超时');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('agentBackend', () => {
  let server: ViteDevServer;
  let base: string;
  let plugin: ReturnType<typeof agentBackend>;

  beforeAll(async () => {
    plugin = agentBackend({ llmBaseUrl: llm.baseUrl });
    server = await createServer({
      configFile: false,
      root: fileURLToPath(new URL('.', import.meta.url)),
      logLevel: 'silent',
      server: { port: 0, host: '127.0.0.1' },
      plugins: [plugin],
    });
    await server.listen();
    base = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
  }, 30_000);

  it('页面的 /v1/* 转发给后端并补上密钥，事件流边收边转', async () => {
    const created = await fetch(`${base}/v1/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '你好' }),
    });
    expect(created.status).toBe(201);
    const { run } = (await created.json()) as { run: { id: string } };
    const events = await fetch(`${base}/v1/runs/${run.id}/events`);
    expect(events.headers.get('content-type')).toContain('text/event-stream');
    const text = await events.text();
    expect(text).toContain('event: run.started');
    expect(text).toContain('event: run.completed');
  }, 30_000);

  it('事件流不缓冲：任务停在等待确认时，已经发生的事件就能读到', async () => {
    const created = await fetch(`${base}/v1/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '[[scenario:tool-approval]] 记一下' }),
    });
    const { run } = (await created.json()) as { run: { id: string } };
    const response = await fetch(`${base}/v1/runs/${run.id}/events`);
    const reader: ReadableStreamDefaultReader<Uint8Array> = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes('event: tool.approval_required')) {
      const { done, value } = await reader.read();
      if (done) throw new Error(`事件流提前结束：${text}`);
      text += decoder.decode(value, { stream: true });
    }
    const cancelled = await fetch(`${base}/v1/runs/${run.id}/cancel`, { method: 'POST' });
    expect(cancelled.status).toBe(200);
    await reader.cancel();
  }, 30_000);

  it('只放行同源请求：别的网站的页面发来的请求返回 403；转发的响应不带 Access-Control-* 头', async () => {
    const crossSite = await fetch(`${base}/v1/runs`, {
      method: 'POST',
      headers: { Origin: 'http://evil.test', 'Content-Type': 'text/plain' },
      body: JSON.stringify({ input: '你好' }),
    });
    expect(crossSite.status).toBe(403);
    expect(crossSite.headers.get('access-control-allow-origin')).toBeNull();
    const otherPort = await fetch(`${base}/v1/runs/run_x`, {
      headers: { Origin: 'http://localhost:1' },
    });
    expect(otherPort.status).toBe(403);
    const sameOrigin = await fetch(`${base}/v1/runs/run_x`, { headers: { Origin: base } });
    expect(sameOrigin.status).toBe(404);
    expect(
      [...sameOrigin.headers.keys()].filter((name) => name.startsWith('access-control-')),
    ).toEqual([]);
  }, 30_000);

  it('Vite 关闭时后端进程结束', async () => {
    const backend = await plugin.api!.backend()!;
    expect(isAlive(backend.servicePid)).toBe(true);
    await server.close();
    await until(() => !isAlive(backend.servicePid));
  }, 30_000);
});

describe('startAgentBackend', () => {
  it('启动它的进程被强制结束（kill -9）后，后端也会结束', async () => {
    const script = `
      import { startAgentBackend } from ${JSON.stringify(fileURLToPath(new URL('../src/vite-agent/index.ts', import.meta.url)))};
      const backend = await startAgentBackend({ llmBaseUrl: ${JSON.stringify(llm.baseUrl)} });
      console.log('pid:' + backend.servicePid);
      setInterval(() => {}, 1000);
    `;
    const parent = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let output = '';
    parent.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    await until(() => /pid:\d+/.test(output), 20_000);
    const servicePid = Number(/pid:(\d+)/.exec(output)![1]);
    expect(isAlive(servicePid)).toBe(true);
    const dirsBefore = backendDirs().length;
    expect(dirsBefore).toBeGreaterThan(0);
    parent.kill('SIGKILL');
    await once(parent, 'exit');
    await until(() => !isAlive(servicePid));
    // 临时数据目录由看护进程在服务退出后删除
    await until(() => backendDirs().length === dirsBefore - 1);
  }, 40_000);

  it('后端在运行中意外退出时说明原因并带上最后的输出', async () => {
    const messages: string[] = [];
    const backend = await startAgentBackend({
      llmBaseUrl: llm.baseUrl,
      onUnexpectedExit: (message) => messages.push(message),
    });
    process.kill(backend.servicePid, 'SIGKILL');
    await until(() => messages.length === 1);
    expect(messages[0]).toMatch(/Agent 服务意外退出/);
    await backend.stop();
  }, 40_000);

  it('stop 结束后端；启动失败时说明原因并带上服务输出', async () => {
    const backend = await startAgentBackend({ llmBaseUrl: llm.baseUrl });
    expect(isAlive(backend.servicePid)).toBe(true);
    await backend.stop();
    await until(() => !isAlive(backend.servicePid));
    await expect(startAgentBackend({ env: { HEARTBEAT_MS: '0' } })).rejects.toThrow(
      /Agent 服务没能启动/,
    );
  }, 40_000);
});
