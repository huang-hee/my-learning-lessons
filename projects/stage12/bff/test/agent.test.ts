import { createServer, type RequestListener, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createAgentClient, MAX_EVENT_BATCH_SIZE } from '../src/agent.ts';

const context = {
  requestId: 'request-original',
  tenantId: 'tenant-a',
  subjectId: 'user-a',
  scopes: [],
};
const at = '2026-01-02T03:04:05.000Z';
const run = {
  id: 'run_1',
  session_id: 'ses_1',
  status: 'waiting_approval',
  created_at: at,
  last_seq: 3,
};

const closeServers: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(closeServers.splice(0).map((close) => close()));
});

async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closeServers.push(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        for (const socket of sockets) socket.destroy();
      }),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

function event(seq: number): string {
  return `id: ${seq}\r\nevent: tool.approval_required\r\ndata: ${JSON.stringify({
    seq,
    run_id: run.id,
    type: 'tool.approval_required',
    at,
    data: { call_id: 'call_1', name: 'save_note', arguments: { title: '巡检' } },
  })}\r\n\r\n`;
}

describe('Agent Core 适配器', () => {
  it('经 Realtime 创建，幂等键在同一主体内稳定并隔离其他主体和租户', async () => {
    const seenKeys = new Set<string | string[] | undefined>();
    const requests: Array<{
      url: string | undefined;
      authorization: string | undefined;
      body: unknown;
    }> = [];
    const realtimeUrl = await listen((req, res) => {
      const key = req.headers['idempotency-key'];
      const status = seenKeys.has(key) ? 200 : 201;
      seenKeys.add(key);
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk: string) => (body += chunk));
      req.on('end', () => {
        requests.push({
          url: req.url,
          authorization: req.headers.authorization,
          body: JSON.parse(body),
        });
        json(res, status, { run });
      });
    });
    const agent = createAgentClient({
      agentUrl: 'http://127.0.0.1:1',
      realtimeUrl,
      apiKey: 'service',
    });
    const create = { input: '创建运行', idempotencyKey: 'same', context };

    await expect(agent.createRun(create)).resolves.toEqual({
      id: 'run_1',
      upstreamSessionId: 'ses_1',
      status: 'waiting_approval',
      createdAt: at,
      lastSeq: 3,
      created: true,
    });
    await expect(
      agent.createRun({ ...create, context: { ...context, requestId: 'request-retry' } }),
    ).resolves.toMatchObject({ created: false });
    await expect(
      agent.createRun({
        ...create,
        upstreamSessionId: 'ses_1',
        context: { ...context, subjectId: 'user-b' },
      }),
    ).resolves.toMatchObject({ created: true });
    await expect(
      agent.createRun({ ...create, context: { ...context, tenantId: 'tenant-b' } }),
    ).resolves.toMatchObject({ created: true });
    expect(seenKeys.size).toBe(3);
    expect(seenKeys.has('same')).toBe(false);
    expect(requests[0]).toEqual({
      url: '/v1/runs',
      authorization: 'Bearer service',
      body: { input: '创建运行' },
    });
    expect(requests[2]?.body).toEqual({ input: '创建运行', session_id: 'ses_1' });
  });

  it('状态、审批与取消直接请求 Core，冲突保留业务原因', async () => {
    const requests: Array<{ method: string | undefined; url: string | undefined; body: string }> =
      [];
    const agentUrl = await listen((req, res) => {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk: string) => (body += chunk));
      req.on('end', () => {
        requests.push({ method: req.method, url: req.url, body });
        if (body.includes('reject')) {
          return json(res, 409, { error: { code: 'approval_conflict', message: '审批决定冲突' } });
        }
        const status =
          req.method === 'GET'
            ? 'waiting_approval'
            : req.url?.endsWith('/cancel')
              ? 'cancelled'
              : 'running';
        json(res, 200, { run: { ...run, status } });
      });
    });
    const agent = createAgentClient({
      realtimeUrl: 'http://127.0.0.1:1',
      agentUrl,
      apiKey: 'service',
    });
    await expect(agent.getRun(run.id)).resolves.toMatchObject({ status: 'waiting_approval' });
    await expect(agent.decideApproval(run.id, 'call/1', 'approve')).resolves.toMatchObject({
      status: 'running',
    });
    await expect(agent.decideApproval(run.id, 'call/1', 'reject')).rejects.toMatchObject({
      status: 409,
      code: 'invalid_request',
      retryable: false,
      details: { upstreamCode: 'approval_conflict' },
    });
    await expect(agent.cancelRun(run.id)).resolves.toMatchObject({ status: 'cancelled' });
    expect(requests).toEqual([
      { method: 'GET', url: '/v1/runs/run_1', body: '' },
      { method: 'POST', url: '/v1/runs/run_1/approvals/call%2F1', body: '{"decision":"approve"}' },
      { method: 'POST', url: '/v1/runs/run_1/approvals/call%2F1', body: '{"decision":"reject"}' },
      { method: 'POST', url: '/v1/runs/run_1/cancel', body: '{}' },
    ]);
  });

  it('运行等待审批时按快照读取分片事件，完成后关闭仍开放的连接', async () => {
    const streamClosed = Promise.withResolvers<void>();
    const cursors: Array<string | string[] | undefined> = [];
    const agentUrl = await listen((req, res) => {
      if (!req.url?.endsWith('/events')) return json(res, 200, { run });
      cursors.push(req.headers['last-event-id']);
      res.on('close', streamClosed.resolve);
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      const bytes = Buffer.from(
        `: 心跳\r\n\r\nretry: 1000\r\n\r\n${event(2)}${event(3)}${event(4)}`,
      );
      const split = bytes.indexOf('检') + 1;
      res.write(bytes.subarray(0, split));
      setImmediate(() => res.write(bytes.subarray(split)));
    });
    const agent = createAgentClient({ agentUrl, realtimeUrl: agentUrl, apiKey: 'service' });
    const events = await agent.readEvents(run.id, 1, context);

    expect(cursors).toEqual(['1']);
    expect(events.map(({ seq }) => seq)).toEqual([2, 3]);
    expect(events[1]).toEqual({
      version: 1,
      eventId: 'run_1:3',
      eventType: 'tool.approval_required',
      seq: 3,
      occurredAt: at,
      requestId: context.requestId,
      tenantId: context.tenantId,
      runId: run.id,
      data: { call_id: 'call_1', name: 'save_note', arguments: { title: '巡检' } },
    });
    await streamClosed.promise;
    await expect(agent.readEvents(run.id, 3, context)).resolves.toEqual([]);
    await expect(agent.readEvents(run.id, 4, context)).resolves.toEqual([]);
    expect(cursors).toEqual(['1']);
  });

  it('历史批量达到上限后继续使用最后一个序号增量读取', async () => {
    const lastSeq = MAX_EVENT_BATCH_SIZE + 2;
    const agentUrl = await listen((req, res) => {
      if (!req.url?.endsWith('/events'))
        return json(res, 200, { run: { ...run, last_seq: lastSeq } });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const cursor = Number(req.headers['last-event-id']);
      for (let seq = cursor + 1; seq <= lastSeq; seq++) {
        res.write(event(seq));
      }
    });
    const agent = createAgentClient({ agentUrl, realtimeUrl: agentUrl, apiKey: 'service' });
    const first = await agent.readEvents(run.id, 0, context);
    expect(first).toHaveLength(MAX_EVENT_BATCH_SIZE);
    const remaining = await agent.readEvents(run.id, first.at(-1)?.seq ?? 0, context);
    expect(remaining.map(({ seq }) => seq)).toEqual([MAX_EVENT_BATCH_SIZE + 1, lastSeq]);
  });

  it('提前断开的历史返回可重试 502，停滞的历史返回 504', async () => {
    let stall = false;
    const agentUrl = await listen((req, res) => {
      if (!req.url?.endsWith('/events')) return json(res, 200, { run });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(event(2));
      if (!stall) res.end();
    });
    const agent = createAgentClient({
      agentUrl,
      realtimeUrl: agentUrl,
      apiKey: 'service',
      timeoutMs: 500,
    });

    await expect(agent.readEvents(run.id, 1, context)).rejects.toMatchObject({
      status: 502,
      code: 'upstream_unavailable',
      retryable: true,
    });
    stall = true;
    await expect(agent.readEvents(run.id, 1, context)).rejects.toMatchObject({
      status: 504,
      code: 'timeout',
      retryable: true,
    });
  });

  it('上游拒绝内部服务凭据时返回可重试 502', async () => {
    const agentUrl = await listen((_, res) =>
      json(res, 401, { error: { code: 'unauthorized', message: '上游凭据不正确' } }),
    );
    const agent = createAgentClient({ agentUrl, realtimeUrl: agentUrl, apiKey: 'service' });
    await expect(agent.getRun(run.id)).rejects.toMatchObject({
      status: 502,
      code: 'upstream_unavailable',
      retryable: true,
    });
  });
});
