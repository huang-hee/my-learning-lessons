import { createServer, type RequestListener } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createKnowledgeApi } from '../src/knowledge.ts';

const edgeContext = Buffer.from(
  '{"requestId":"req","tenantId":"tenant","subjectId":"用户","scopes":["runs:read"]}',
).toString('base64url');
const workspace = { workspaceId: 'workspace', edgeContext };
const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function serve(handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试服务未绑定端口');
  cleanup.push(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  );
  return `http://127.0.0.1:${address.port}`;
}

describe('知识服务 HTTP 适配器', () => {
  it('按原 UTF-8 上下文和内部凭据发送经过约束的请求', async () => {
    const captured = vi.fn();
    const text = '\n🏨\n  原文  \n';
    const payload = {
      document: {
        sourceId: 'source-1',
        title: '差旅办法',
        activeVersion: 1,
        versions: [{ version: 1, chunkCount: 1, createdAt: '2026-01-01T00:00:00Z' }],
      },
    };
    const url = await serve((request, response) => {
      request.setEncoding('utf8');
      const parts: string[] = [];
      request.on('data', (chunk: string) => parts.push(chunk));
      request.on('end', () => {
        captured({
          path: request.url,
          method: request.method,
          context: request.headers['x-edge-context'],
          token: request.headers['x-knowledge-token'],
          body: JSON.parse(parts.join('')) as unknown,
        });
        response
          .writeHead(201, { 'content-type': 'application/json' })
          .end(JSON.stringify(payload));
      });
    });
    const service = createKnowledgeApi({ url, internalToken: 'internal' });
    await expect(service.importDocument(workspace, '差旅办法', text)).resolves.toEqual(
      payload.document,
    );
    expect(captured).toHaveBeenCalledWith({
      path: '/v1/knowledge/documents',
      method: 'POST',
      context: edgeContext,
      token: 'internal',
      body: { workspaceId: 'workspace', title: '差旅办法', text },
    });
  });

  it('拒绝未知字段、失配计划和错误 Unicode 引用偏移', async () => {
    const plan = {
      answerId: 'answer-1',
      question: '问题',
      tool: 'save_note',
      arguments: { title: '标题', content: '正文' },
      citations: [
        {
          sourceId: 'source-1',
          title: '资料',
          version: 1,
          chunkId: 'chunk-1',
          start: 2,
          end: 3,
          quote: '🏨',
        },
      ],
    };
    const invalidPlans = [
      { ...plan, answerId: 'another-answer' },
      { ...plan, arguments: { ...plan.arguments, command: 'unexpected' } },
      { ...plan, citations: [{ ...plan.citations[0], end: 4 }] },
    ];
    const results = [...invalidPlans, plan];
    const url = await serve((request, response) => {
      request.resume();
      response
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ plan: results.shift() }));
    });
    const service = createKnowledgeApi({ url, internalToken: 'internal' });
    for (let index = 0; index < invalidPlans.length; index++) {
      await expect(service.plan(workspace, 'answer-1', '标题')).rejects.toMatchObject({
        status: 502,
        code: 'upstream_unavailable',
      });
    }
    await expect(service.plan(workspace, 'answer-1', '标题')).resolves.toEqual(plan);
  });

  it('拒绝重定向、超出上限的响应和无效的上游凭据', async () => {
    const redirected = vi.fn<RequestListener>((request, response) => {
      request.resume();
      response.end();
    });
    const target = await serve(redirected);
    const responses = [
      [307, { location: target }, ''],
      [
        200,
        { 'content-type': 'application/json' },
        JSON.stringify({ documents: [], canWrite: true, large: 'x'.repeat(8 * 1024 * 1024) }),
      ],
      [
        401,
        { 'content-type': 'application/json' },
        JSON.stringify({ error: { code: 'unauthorized', message: '内部凭据无效' } }),
      ],
    ] as const;
    const queue = [...responses];
    const url = await serve((request, response) => {
      request.resume();
      const [status, headers, body] = queue.shift()!;
      response.writeHead(status, headers).end(body);
    });
    const service = createKnowledgeApi({ url, internalToken: 'internal' });
    for (let index = 0; index < responses.length; index++) {
      await expect(service.list(workspace)).rejects.toMatchObject({ status: 502, retryable: true });
    }
    expect(redirected).not.toHaveBeenCalled();
  });

  it('对业务错误保留契约状态，对超时和不可用区分 504 与 503', async () => {
    const url = await serve((request, response) => {
      request.resume();
      if (request.url?.includes('pending')) return;
      if (request.url?.includes('unavailable')) {
        response.writeHead(503).end();
        return;
      }
      response.writeHead(404, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          error: {
            code: 'not_found',
            message: '资源不存在',
            requestId: 'upstream',
            retryable: false,
          },
        }),
      );
    });
    const service = createKnowledgeApi({ url, internalToken: 'internal', timeoutMs: 200 });
    await expect(service.readVersion(workspace, 'not-found', 1)).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
      retryable: false,
    });
    await expect(service.readVersion(workspace, 'unavailable', 1)).rejects.toMatchObject({
      status: 503,
      code: 'upstream_unavailable',
      retryable: true,
    });
    await expect(service.readVersion(workspace, 'pending', 1)).rejects.toMatchObject({
      status: 504,
      code: 'timeout',
      retryable: true,
    });
  });

  it('配置只接受无凭据和路径的回环 URL', () => {
    for (const url of [
      'http://example.test',
      'http://test@127.0.0.1',
      'http://127.0.0.1/base',
      'https://127.0.0.1',
    ]) {
      expect(() => createKnowledgeApi({ url, internalToken: 'internal' })).toThrow('本机 HTTP');
    }
  });
});
