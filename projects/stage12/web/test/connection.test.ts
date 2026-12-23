import type { Stage12EventEnvelope } from '@mll/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type WorkbenchApi } from '../src/api.ts';
import { WorkbenchConnection, type ConnectionOptions } from '../src/connection.ts';

interface SentFrame {
  type: 'subscribe' | 'unsubscribe';
  id: string;
  topic?: string;
  last_seq?: number;
}

class SocketStub extends EventTarget {
  readonly sent: SentFrame[] = [];
  readyState = 0;

  send(data: string): void {
    this.sent.push(JSON.parse(data) as SentFrame);
  }

  open(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }

  receive(data: object): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
  }

  close(code = 1000): void {
    this.readyState = 3;
    const event = Object.assign(new Event('close'), { code });
    this.dispatchEvent(event);
  }

  subscription(topic: string): SentFrame | undefined {
    return this.sent.findLast((frame) => frame.type === 'subscribe' && frame.topic === topic);
  }
}

const at = '2026-01-01T00:00:00.000Z';

function history(runId: string, seq: number, eventType = 'message.delta'): Stage12EventEnvelope {
  return {
    version: 1,
    runId,
    eventId: `${runId}:${seq}`,
    seq,
    eventType,
    occurredAt: at,
    data: { message_id: 'msg_1', delta: '文' },
    tenantId: 'ops',
    requestId: 'request_1',
  };
}

function deliver(socket: SocketStub, id: string, seq: number, event = 'message.delta') {
  socket.receive({ type: 'event', id, seq, event, at, data: { message_id: 'msg_1', delta: '字' } });
}

const active: WorkbenchConnection[] = [];

function setup() {
  const listEvents = vi.fn<WorkbenchApi['listEvents']>().mockResolvedValue([]);
  const createTicket = vi
    .fn<WorkbenchApi['createTicket']>()
    .mockImplementation(() =>
      Promise.resolve({ ticket: `ticket-${createTicket.mock.calls.length}`, expires_at: at }),
    );
  const api = {
    listWorkspaces: vi.fn(),
    listSessions: vi.fn(),
    createSession: vi.fn(),
    listRuns: vi.fn(),
    getRun: vi.fn(),
    createRun: vi.fn(),
    cancelRun: vi.fn(),
    decideApproval: vi.fn(),
    createTicket,
    listEvents,
  } satisfies WorkbenchApi;
  const sockets: SocketStub[] = [];
  const makeSocket = vi.fn(() => {
    const socket = new SocketStub();
    sockets.push(socket);
    return socket as unknown as WebSocket;
  });
  const onRunEvents = vi.fn<ConnectionOptions['onRunEvents']>();
  const onRunCreated = vi.fn();
  const onStatus = vi.fn();
  const onUnauthorized = vi.fn();
  const onTopicError = vi.fn();
  const onTopicReady = vi.fn();
  const connection = new WorkbenchConnection(api, {
    onRunEvents,
    onRunCreated,
    onStatus,
    onUnauthorized,
    onTopicError,
    onTopicReady,
    makeSocket,
    origin: 'https://workbench.example',
    retryDelayMs: 1,
  });
  active.push(connection);
  return {
    connection,
    sockets,
    makeSocket,
    createTicket,
    listEvents,
    onRunEvents,
    onRunCreated,
    onStatus,
    onUnauthorized,
    onTopicError,
    onTopicReady,
  };
}

async function socketAt(sockets: SocketStub[], index: number): Promise<SocketStub> {
  await vi.waitFor(() => expect(sockets[index]).toBeDefined());
  const socket = sockets[index]!;
  socket.open();
  return socket;
}

afterEach(() => {
  for (const connection of active.splice(0)) connection.close();
});

describe('工作台实时连接', () => {
  it('空会话无需订阅确认，映射后与多个运行共用一条连接', async () => {
    const { connection, sockets, makeSocket, onRunCreated, onRunEvents, onStatus } = setup();
    connection.watch('session_1', []);
    const socket = await socketAt(sockets, 0);
    expect(makeSocket).toHaveBeenCalledExactlyOnceWith(
      'wss://workbench.example/v1/ws?ticket=ticket-1',
    );
    const session = socket.subscription('session:session_1')!;
    expect(session).toMatchObject({ last_seq: 0 });
    expect(onStatus).toHaveBeenLastCalledWith('connected');

    connection.watch('session_1', [{ id: 'run_1' }, { id: 'run_2' }]);
    await vi.waitFor(() => expect(socket.subscription('run:run_2')).toBeDefined());
    const first = socket.subscription('run:run_1')!;
    const second = socket.subscription('run:run_2')!;
    socket.receive({ ...session, type: 'subscribed' });
    socket.receive({
      type: 'event',
      id: session.id,
      seq: 1,
      event: 'run.created',
      at,
      data: { run_id: 'run_1' },
    });
    socket.receive({
      type: 'event',
      id: session.id,
      seq: 1,
      event: 'run.created',
      at,
      data: { run_id: 'run_1' },
    });
    deliver(socket, first.id, 1);
    deliver(socket, first.id, 1);
    deliver(socket, second.id, 1);
    expect(onRunCreated).toHaveBeenCalledExactlyOnceWith('session_1', 'run_1');
    expect(onRunEvents.mock.calls).toMatchObject([
      ['run_1', [{ runId: 'run_1', seq: 1 }]],
      ['run_2', [{ runId: 'run_2', seq: 1 }]],
    ]);
  });

  it('分页取得全部历史，再从连续游标处理慢客户端断开', async () => {
    const { connection, sockets, listEvents, onRunEvents, createTicket, onStatus } = setup();
    listEvents
      .mockResolvedValueOnce(Array.from({ length: 200 }, (_, index) => history('run_1', index + 1)))
      .mockResolvedValueOnce([history('run_1', 201)])
      .mockResolvedValueOnce([history('run_1', 203)]);
    connection.watch('session_1', [{ id: 'run_1' }]);
    const socket = await socketAt(sockets, 0);
    const initial = socket.subscription('run:run_1')!;
    expect(initial.last_seq).toBe(201);
    deliver(socket, initial.id, 202);
    socket.close(4008);
    expect(onStatus).toHaveBeenLastCalledWith('reconnecting', '连接积压，正在补读记录');

    const resumed = await socketAt(sockets, 1);
    await vi.waitFor(() =>
      expect(resumed.subscription('run:run_1')).toMatchObject({ last_seq: 203 }),
    );
    expect(resumed.subscription('session:session_1')).toMatchObject({ last_seq: 0 });
    expect(createTicket).toHaveBeenCalledTimes(2);
    expect(listEvents.mock.calls.map(([id, after]) => [id, after])).toEqual([
      ['run_1', 0],
      ['run_1', 200],
      ['run_1', 202],
    ]);
    expect(onRunEvents.mock.calls.map(([, events]) => events.length)).toEqual([200, 1, 1, 1]);
  });

  it('发现乱序缺口或 resync_required 时按已应用序号补洞', async () => {
    const { connection, sockets, listEvents, onRunEvents } = setup();
    listEvents
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([history('run_1', 2), history('run_1', 3)])
      .mockResolvedValueOnce([history('run_1', 4)]);
    connection.watch('session_1', [{ id: 'run_1' }]);
    const socket = await socketAt(sockets, 0);
    const initial = socket.subscription('run:run_1')!;
    deliver(socket, initial.id, 1);
    deliver(socket, initial.id, 3);
    deliver(socket, initial.id, 2);

    await vi.waitFor(() => expect(socket.subscription('run:run_1')?.last_seq).toBe(3));
    const resumed = socket.subscription('run:run_1')!;
    expect(resumed.id).not.toBe(initial.id);
    expect(socket.sent).toContainEqual({ type: 'unsubscribe', id: initial.id });
    socket.receive({ type: 'resync_required', id: resumed.id, last_seq: 3 });
    await vi.waitFor(() => expect(socket.subscription('run:run_1')?.last_seq).toBe(4));
    expect(socket.sent).not.toContainEqual({ type: 'unsubscribe', id: resumed.id });
    expect(onRunEvents.mock.calls.map(([, events]) => events.map((event) => event.seq))).toEqual([
      [1],
      [2, 3],
      [4],
    ]);
  });

  it('切换会话按订阅编号清理旧实时事件和未完成的 HTTP 历史', async () => {
    const { connection, sockets, listEvents, onRunEvents, onRunCreated } = setup();
    let finishOldHistory: (page: Stage12EventEnvelope[]) => void = () => {};
    listEvents.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOldHistory = resolve;
        }),
    );
    connection.watch('session_1', [{ id: 'run_1' }]);
    const socket = await socketAt(sockets, 0);
    const oldSession = socket.subscription('session:session_1')!;
    const oldHistorySignal = listEvents.mock.calls[0]?.[2];

    connection.watch('session_2', [{ id: 'run_2', lastSeq: 8 }]);
    expect(oldHistorySignal?.aborted).toBe(true);
    finishOldHistory([history('run_1', 1)]);
    socket.receive({
      type: 'event',
      id: oldSession.id,
      seq: 1,
      event: 'run.created',
      at,
      data: { run_id: 'run_1' },
    });

    await vi.waitFor(() => expect(socket.subscription('run:run_2')?.last_seq).toBe(8));
    expect(socket.sent).toContainEqual({ type: 'unsubscribe', id: oldSession.id });
    expect(socket.subscription('run:run_1')).toBeUndefined();
    expect(onRunCreated).not.toHaveBeenCalled();
    expect(onRunEvents).not.toHaveBeenCalled();
  });

  it('收到终态后释放运行主题，重连只恢复仍在使用的主题', async () => {
    const { connection, sockets, listEvents, onRunEvents } = setup();
    connection.watch('session_1', [{ id: 'run_1' }]);
    const socket = await socketAt(sockets, 0);
    const initial = socket.subscription('run:run_1')!;
    deliver(socket, initial.id, 1, 'run.cancelled');
    socket.close(1006);

    const resumed = await socketAt(sockets, 1);
    expect(resumed.subscription('run:run_1')).toBeUndefined();
    expect(resumed.subscription('session:session_1')).toBeDefined();
    expect(listEvents).toHaveBeenCalledTimes(1);
    expect(onRunEvents).toHaveBeenCalledExactlyOnceWith('run_1', [
      expect.objectContaining({ eventType: 'run.cancelled', seq: 1 }),
    ]);
  });

  it('凭据到期断开后重新换票续读，换票被拒绝时停止重连并要求更换凭据', async () => {
    const { connection, sockets, createTicket, onStatus, onUnauthorized } = setup();
    connection.watch('session_1', []);
    (await socketAt(sockets, 0)).close(4401);
    expect(onStatus).toHaveBeenLastCalledWith('reconnecting', '访问凭据已到期，正在重新确认');
    const socket = await socketAt(sockets, 1);
    expect(createTicket).toHaveBeenCalledTimes(2);
    expect(onUnauthorized).not.toHaveBeenCalled();

    const denied = new ApiError(401, {
      code: 'unauthorized',
      message: '凭据不可用',
      retryable: false,
    });
    createTicket.mockRejectedValueOnce(denied);
    socket.close(4401);
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalledExactlyOnceWith(denied));
    expect(onStatus).toHaveBeenLastCalledWith('disconnected', '凭据不可用');
    expect(sockets).toHaveLength(2);
  });

  it('一个运行的历史读取失败时只重试这一个，连接和其他运行不受影响', async () => {
    const { connection, sockets, listEvents, createTicket, onStatus, onTopicError, onTopicReady } =
      setup();
    const failure = new ApiError(503, {
      code: 'upstream_unavailable',
      message: '任务服务暂时不可用',
      retryable: true,
    });
    let failing = true;
    listEvents.mockImplementation((id) =>
      failing && id === 'run_1' ? Promise.reject(failure) : Promise.resolve([]),
    );
    connection.watch('session_1', [{ id: 'run_1' }, { id: 'run_2' }]);
    const socket = await socketAt(sockets, 0);
    await vi.waitFor(() =>
      expect(onTopicError).toHaveBeenCalledWith('run:run_1', '任务服务暂时不可用', true),
    );
    await vi.waitFor(() => expect(socket.subscription('run:run_2')).toBeDefined());
    expect(socket.subscription('run:run_1')).toBeUndefined();

    failing = false;
    await vi.waitFor(() => expect(socket.subscription('run:run_1')).toBeDefined());
    expect(onTopicReady).toHaveBeenCalledWith('run:run_1');
    expect(listEvents.mock.calls.filter(([id]) => id === 'run_2')).toHaveLength(1);
    expect(createTicket).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(1);
    expect(onStatus).toHaveBeenLastCalledWith('connected');
  });

  it('不能重试的历史错误只放弃这一个运行，凭据失效仍停止整条连接', async () => {
    const { connection, sockets, listEvents, onStatus, onTopicError, onUnauthorized } = setup();
    listEvents.mockRejectedValueOnce(
      new ApiError(403, { code: 'policy_denied', message: '没有权限', retryable: false }),
    );
    connection.watch('session_1', [{ id: 'run_1' }]);
    const socket = await socketAt(sockets, 0);
    await vi.waitFor(() =>
      expect(onTopicError).toHaveBeenCalledExactlyOnceWith('run:run_1', '没有权限', false),
    );
    expect(socket.subscription('session:session_1')).toBeDefined();
    expect(onStatus).toHaveBeenLastCalledWith('connected');

    const denied = new ApiError(401, {
      code: 'unauthorized',
      message: '凭据不可用',
      retryable: false,
    });
    listEvents.mockRejectedValueOnce(denied);
    connection.watch('session_1', [{ id: 'run_2' }]);
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalledExactlyOnceWith(denied));
    expect(onStatus).toHaveBeenLastCalledWith('disconnected', '凭据不可用');
  });

  it('移除正在等待重试的运行后不再读取它', async () => {
    const { connection, listEvents, onTopicError } = setup();
    listEvents.mockRejectedValue(new Error('读取失败'));
    connection.watch('session_1', [{ id: 'run_1' }]);
    await vi.waitFor(() => expect(onTopicError).toHaveBeenCalled());
    connection.watch('session_1', []);
    const { length } = listEvents.mock.calls;
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(listEvents.mock.calls).toHaveLength(length);
  });

  it('票据请求被拒绝时结束自动重试，可手动再次连接', async () => {
    const { connection, sockets, createTicket, onStatus } = setup();
    createTicket.mockRejectedValueOnce(
      new ApiError(401, {
        code: 'unauthorized',
        message: '凭据不可用',
        retryable: false,
      }),
    );
    connection.watch('session_1', []);
    await vi.waitFor(() => expect(onStatus).toHaveBeenLastCalledWith('disconnected', '凭据不可用'));
    expect(createTicket).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(0);

    connection.reconnect();
    await socketAt(sockets, 0);
    expect(createTicket).toHaveBeenCalledTimes(2);
    expect(onStatus).toHaveBeenLastCalledWith('connected');
  });
});
