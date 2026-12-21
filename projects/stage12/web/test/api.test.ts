import { describe, expect, it, vi } from 'vitest';
import { createApi, type Run } from '../src/api.ts';

const run: Run = {
  id: 'run_1',
  sessionId: 'session_1',
  input: '核对差旅费用',
  status: 'queued',
  createdAt: '2026-01-01T00:00:00.000Z',
  lastSeq: 0,
};

describe('工作台 HTTP 客户端', () => {
  it('从同源入口读取资源、补读历史和换取连接票据', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ workspaces: [{ id: 'ops', name: '运营中心' }] }))
      .mockResolvedValueOnce(Response.json({ sessions: [] }))
      .mockResolvedValueOnce(
        Response.json({ session: { id: 'session_1', workspaceId: 'ops' } }, { status: 201 }),
      )
      .mockResolvedValueOnce(Response.json({ runs: [run] }))
      .mockResolvedValueOnce(Response.json({ run }))
      .mockResolvedValueOnce(Response.json({ events: [] }))
      .mockResolvedValueOnce(
        Response.json(
          { ticket: 'single-use', expires_at: '2026-01-01T00:00:30.000Z' },
          { status: 201 },
        ),
      );
    const api = createApi('example-key', fetcher);
    const signal = new AbortController().signal;

    await expect(api.listWorkspaces(signal)).resolves.toEqual([{ id: 'ops', name: '运营中心' }]);
    await expect(api.listSessions('运营 & 测试')).resolves.toEqual([]);
    await expect(api.createSession('ops', '费用核对')).resolves.toMatchObject({ id: 'session_1' });
    await expect(api.listRuns(run.sessionId)).resolves.toEqual([run]);
    await expect(api.getRun(run.id)).resolves.toEqual(run);
    await expect(api.listEvents(run.id, 200)).resolves.toEqual([]);
    await expect(api.createTicket()).resolves.toMatchObject({ ticket: 'single-use' });

    const paths = fetcher.mock.calls.map(([path]) => path);
    expect(paths).toEqual([
      '/v1/workspaces',
      '/v1/sessions?workspaceId=%E8%BF%90%E8%90%A5+%26+%E6%B5%8B%E8%AF%95',
      '/v1/sessions',
      '/v1/runs?sessionId=session_1',
      '/v1/runs/run_1',
      '/v1/runs/run_1/events?after=200',
      '/v1/tickets',
    ]);
    expect(fetcher.mock.calls[0]?.[1]?.signal).toBe(signal);
    for (const [, init] of fetcher.mock.calls) {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer example-key');
      expect(init).toMatchObject({ mode: 'same-origin', redirect: 'error', cache: 'no-store' });
    }
    expect(fetcher.mock.calls[2]?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ workspaceId: 'ops', title: '费用核对' }),
    });
    expect(fetcher.mock.calls[6]?.[1]).toMatchObject({ method: 'POST', body: '{}' });
  });

  it('响应丢失后用原幂等键重试并接受 200 重放结果', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(Response.json({ run }, { status: 200 }));
    await expect(
      createApi('example-key', fetcher).createRun(run.sessionId, run.input, 'key-1'),
    ).resolves.toEqual(run);
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [path, init] of fetcher.mock.calls) {
      expect(path).toBe('/v1/runs');
      expect(init?.body).toBe(JSON.stringify({ sessionId: run.sessionId, input: run.input }));
      expect(new Headers(init?.headers).get('idempotency-key')).toBe('key-1');
    }
  });

  it('取消和审批使用相应的写入路由，遇到限流把重试间隔交给调用方', async () => {
    const error = {
      code: 'rate_limited',
      message: '请求超过限流上限',
      retryable: true,
      requestId: 'trace-1',
    };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ run: { ...run, status: 'cancelled' } }))
      .mockResolvedValueOnce(
        Response.json({ error }, { status: 429, headers: { 'Retry-After': '4' } }),
      );
    const api = createApi('example-key', fetcher);
    await expect(api.cancelRun(run.id)).resolves.toMatchObject({ status: 'cancelled' });
    await expect(api.decideApproval(run.id, 'tool_1', 'reject')).rejects.toMatchObject({
      ...error,
      status: 429,
      retryAfterSeconds: 4,
    });
    expect(fetcher.mock.calls).toMatchObject([
      ['/v1/runs/run_1/cancel', { method: 'POST', body: '{}' }],
      ['/v1/runs/run_1/approvals/tool_1', { method: 'POST', body: '{"decision":"reject"}' }],
    ]);
  });

  it('幂等冲突和主动中止都不触发自动重新提交', async () => {
    const aborter = new AbortController();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          {
            error: { code: 'idempotency_conflict', message: '幂等键重复', retryable: false },
          },
          { status: 409 },
        ),
      )
      .mockImplementationOnce(() => {
        aborter.abort();
        return Promise.reject(new TypeError('Failed to fetch'));
      });
    const api = createApi('example-key', fetcher);
    await expect(api.createRun(run.sessionId, run.input, 'key-1')).rejects.toMatchObject({
      code: 'idempotency_conflict',
      status: 409,
    });
    await expect(
      api.createRun(run.sessionId, run.input, 'key-2', aborter.signal),
    ).rejects.toHaveProperty('name', 'AbortError');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
