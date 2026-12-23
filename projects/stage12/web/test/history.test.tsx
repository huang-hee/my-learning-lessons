// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { Run } from '../src/api';
import { App } from '../src/App';

const at = '2026-01-01T09:41:02.000Z';
const sockets: SocketStub[] = [];

class SocketStub extends EventTarget {
  readyState = 1;
  sent: { type: string; id: string; topic?: string; last_seq?: number }[] = [];

  constructor() {
    super();
    sockets.push(this);
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }

  send(value: string) {
    this.sent.push(JSON.parse(value) as SocketStub['sent'][number]);
  }

  close() {
    this.readyState = 3;
  }

  subscription(topic: string) {
    return this.sent.findLast((frame) => frame.type === 'subscribe' && frame.topic === topic);
  }

  /** 会话主题从 last_seq 之后重放，每个运行一条通知。 */
  announce(session: string, runs: readonly Run[]) {
    const { id, last_seq: after = 0 } = this.subscription(`session:${session}`)!;
    for (const [index, run] of runs.entries()) {
      if (index < after) continue;
      const data = JSON.stringify({
        type: 'event',
        id,
        seq: index + 1,
        event: 'run.created',
        at,
        data: { run_id: run.id },
      });
      this.dispatchEvent(new MessageEvent('message', { data }));
    }
  }
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sockets.length = 0;
});

function completedRun(index: number): Run {
  return {
    id: `run-${index}`,
    sessionId: 's1',
    input: `第 ${index} 次核对`,
    status: 'completed',
    lastSeq: 1,
    createdAt: new Date(Date.parse(at) + index * 1000).toISOString(),
  };
}

function gateway(count: number) {
  const runs = Array.from({ length: count }, (_, index) => completedRun(index + 1));
  const requests: string[] = [];
  vi.stubGlobal('WebSocket', SocketStub);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      await Promise.resolve();
      requests.push(path);
      const { pathname, searchParams } = new URL(path, 'http://localhost');
      if (pathname === '/v1/workspaces')
        return Response.json({ workspaces: [{ id: 'workspace', name: '运营中心' }] });
      if (pathname === '/v1/sessions') {
        const session = { workspaceId: 'workspace', createdAt: at };
        return Response.json({
          sessions: [
            { ...session, id: 's1', title: '差旅核对' },
            { ...session, id: 's2', title: '空会话' },
          ],
        });
      }
      if (pathname === '/v1/tickets') return Response.json({ ticket: 'ticket', expires_at: at });
      if (pathname === '/v1/runs')
        return Response.json({ runs: searchParams.get('sessionId') === 's1' ? runs : [] });
      const [, , , runId, resource] = pathname.split('/');
      const run = runs.find(({ id }) => id === runId);
      if (run && resource === 'events') {
        const event = {
          version: 1,
          eventId: `${run.id}:1`,
          seq: 1,
          eventType: 'run.completed',
          occurredAt: at,
          requestId: 'request',
          tenantId: 'tenant',
          runId: run.id,
          data: { output: `${run.input}的结果` },
        };
        return Response.json({ events: [event] });
      }
      if (run && resource === undefined) return Response.json({ run });
      return Response.json({}, { status: 404 });
    }),
  );
  return { runs, requests };
}

async function openSession() {
  await userEvent.click(await screen.findByRole('button', { name: /打开会话.*差旅核对/ }));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 250));

it('打开会话的请求数不随历史运行增长，切走再切回也不逐个请求', async () => {
  const totals: number[] = [];
  for (const count of [3, 100]) {
    const { runs, requests } = gateway(count);
    render(<App initialToken="token" />);
    await screen.findByRole('button', { name: /打开会话.*差旅核对/ });
    const before = requests.length;
    await openSession();
    await screen.findAllByText(new RegExp(`第 ${count} 次核对的结果`));
    await waitFor(() => expect(sockets.at(-1)?.subscription('session:s1')).toBeDefined());
    sockets.at(-1)!.announce('s1', runs);
    await settle();
    // 换票、运行列表、选中运行的事件各一次。
    expect(requests.slice(before).sort()).toEqual([
      `/v1/runs/run-${count}/events?after=0`,
      '/v1/runs?sessionId=s1',
      '/v1/tickets',
    ]);

    await userEvent.click(screen.getByRole('button', { name: /^空会话/ }));
    await screen.findByRole('textbox', { name: '任务内容' });
    await userEvent.click(screen.getByRole('button', { name: /^差旅核对/ }));
    await waitFor(() =>
      expect(sockets.at(-1)!.sent.filter(({ topic }) => topic === 'session:s1')).toHaveLength(2),
    );
    sockets.at(-1)!.announce('s1', runs);
    await settle();
    // 切换只重新读取两个会话的运行列表，已经收到结束事件的运行不再读取。
    const switched = requests.slice(before + 3).filter((path) => path.startsWith('/v1/runs'));
    expect(switched).toEqual(['/v1/runs?sessionId=s2', '/v1/runs?sessionId=s1']);
    totals.push(requests.length - before);
    cleanup();
  }
  expect(totals[1]).toBe(totals[0]);
});

it('别处一次新建多个运行时只刷新一次列表，新的运行出现在历史里', async () => {
  const { runs, requests } = gateway(2);
  render(<App initialToken="token" />);
  await openSession();
  await waitFor(() => expect(sockets.at(-1)?.subscription('session:s1')).toBeDefined());
  await screen.findAllByText(/第 2 次核对的结果/);
  const before = requests.length;
  for (let index = 3; index <= 12; index++) runs.push(completedRun(index));
  sockets.at(-1)!.announce('s1', runs);
  expect(await screen.findByRole('option', { name: /第 12 次核对/ })).toBeDefined();
  await settle();
  expect(requests.slice(before).filter((path) => !path.includes('/events'))).toEqual([
    '/v1/runs?sessionId=s1',
  ]);
});

it('一条运行渲染出错时只替换运行记录，导航和历史运行仍可使用', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { runs } = gateway(2);
  // 缺少工具列表的快照会让运行页在渲染时抛错。
  runs[1]!.agentSnapshot = { projectId: 'p1', projectName: '助手', version: 1 } as never;
  render(<App initialToken="token" />);
  await openSession();
  expect((await screen.findByRole('alert')).textContent).toContain('运行记录显示出错');
  expect(screen.getByRole('navigation', { name: '工作区导航' })).toBeDefined();

  await userEvent.selectOptions(screen.getByRole('combobox', { name: '历史运行' }), 'run-1');
  expect((await screen.findAllByText(/第 1 次核对的结果/)).length).toBeGreaterThan(0);
  expect(screen.queryByRole('alert')).toBeNull();
});
