// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { readAdmissionToken } from '../src/admission';
import type { Run } from '../src/api';
import { App } from '../src/App';
import { RunView } from '../src/RunView';

const createdAt = '2026-01-01T09:41:02.000Z';
const title = '上海差旅费用核对';
const content =
  '上海住宿 680 元/晚，上限 650 元/晚，超出 30 元，需补充超标说明。\n' +
  '依据：《差旅管理办法》第 4.2 条（示例资料）。';

class SocketStub extends EventTarget {
  static current: SocketStub | undefined;
  readyState = 1;
  sent: string[] = [];

  constructor() {
    super();
    SocketStub.current = this;
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }

  send(value: string) {
    this.sent.push(value);
  }

  close() {
    this.readyState = 3;
  }
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  SocketStub.current = undefined;
  history.replaceState(null, '', '/');
});

function simulatedGateway() {
  let run: Run | undefined;
  let second: Run | undefined;
  const requests: { path: string; method: string; key: string | null; body: unknown }[] = [];
  const session = { id: 's1', workspaceId: 'workspace', title, createdAt };
  const event = (eventType: string, seq: number, data: unknown = {}) => ({
    version: 1,
    eventId: `event-${seq}`,
    seq,
    eventType,
    occurredAt: createdAt,
    requestId: 'request',
    tenantId: 'tenant',
    runId: 'r1',
    data,
  });
  const recorded = [
    event('run.started', 1),
    event('tool.requested', 2, { call_id: 'call', name: 'save_note' }),
    event('tool.approval_required', 3, {
      call_id: 'call',
      name: 'save_note',
      arguments: { title, content },
    }),
  ];
  let createAttempts = 0;
  let rateLimit = false;
  let deny = false;
  let sessionExists = false;
  let loseSessionResponse = false;
  let failHistoryRead = false;
  vi.stubGlobal('WebSocket', SocketStub);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, request: RequestInit) => {
      await Promise.resolve();
      const path = new URL(url, 'http://localhost').pathname;
      const method = request.method ?? 'GET';
      const body: unknown = typeof request.body === 'string' ? JSON.parse(request.body) : undefined;
      requests.push({
        path,
        method,
        key: new Headers(request.headers).get('Idempotency-Key'),
        body,
      });
      if (path === '/v1/workspaces') {
        if (deny) return Response.json({}, { status: 401 });
        return Response.json({ workspaces: [{ id: 'workspace', name: '运营中心' }] });
      }
      if (path === '/v1/sessions') {
        if (method !== 'POST') return Response.json({ sessions: sessionExists ? [session] : [] });
        sessionExists = true;
        if (loseSessionResponse) {
          loseSessionResponse = false;
          throw new Error('回包丢失');
        }
        return Response.json({ session }, { status: 201 });
      }
      if (path === '/v1/tickets')
        return Response.json({ ticket: 'ticket', expires_at: createdAt }, { status: 201 });
      if (path === '/v1/runs' && method === 'GET') {
        if (failHistoryRead) {
          failHistoryRead = false;
          return Response.json({}, { status: 503 });
        }
        return Response.json({ runs: [run, second].filter(Boolean) });
      }
      if (path === '/v1/runs' && method === 'POST') {
        if (++createAttempts === 1 && rateLimit)
          return Response.json({}, { status: 429, headers: { 'Retry-After': '0' } });
        const input = (body as { input: string }).input;
        if (run) {
          second = { id: 'r2', sessionId: 's1', input, status: 'running', lastSeq: 0, createdAt };
          return Response.json({ run: second }, { status: 201 });
        }
        const failed = input.includes('[[scenario:stream-cut]]');
        if (failed) {
          recorded.splice(
            1,
            2,
            event('message.delta', 2, { message_id: 'cut', delta: '已经收到的回复' }),
            event('run.failed', 3, { error: { message: 'TypeError: terminated' } }),
          );
        }
        run = {
          id: 'r1',
          sessionId: 's1',
          input,
          status: failed ? 'failed' : 'waiting_approval',
          lastSeq: 3,
          createdAt,
        };
        return Response.json({ run }, { status: 201 });
      }
      if (path === '/v1/runs/r2/events') return Response.json({ events: [] });
      if (path === '/v1/runs/r2/cancel' && second) {
        second = { ...second, status: 'cancelled' };
        return Response.json({ run: second });
      }
      if (path === '/v1/runs/r1/events') return Response.json({ events: recorded });
      if (path === '/v1/runs/r1/approvals/call' && run) {
        const decision = (body as { decision: 'approve' | 'reject' }).decision;
        const ws = SocketStub.current;
        const subscription = ws?.sent
          .map((value) => JSON.parse(value) as { id: string; topic: string })
          .find(({ topic }) => topic === 'run:r1');
        for (const next of [
          event('tool.approval_resolved', 4, { call_id: 'call', decision }),
          decision === 'reject'
            ? event('tool.failed', 5, { call_id: 'call', error: { code: 'tool_rejected' } })
            : event('message.delta', 5, { message_id: 'message', delta: '已' }),
          event('message.delta', 6, { message_id: 'message', delta: '处理' }),
          event('message.completed', 7, {
            message_id: 'message',
            content:
              decision === 'approve' ? `已保存笔记「${title}」。\n\n${content}` : '已取消保存',
          }),
          event('message.completed', 8, { message_id: 'other', content: '独立回复保留' }),
          event('run.completed', 9),
        ]) {
          recorded.push(next);
          ws?.dispatchEvent(
            new MessageEvent('message', {
              data: JSON.stringify({
                type: 'event',
                id: subscription?.id,
                seq: next.seq,
                event: next.eventType,
                at: next.occurredAt,
                data: next.data,
              }),
            }),
          );
        }
        run = { ...run, status: 'running', lastSeq: 4 };
        return Response.json({ run });
      }
      return Response.json({}, { status: 404 });
    }),
  );
  return {
    requests,
    limit: () => {
      rateLimit = true;
    },
    deny: () => {
      deny = true;
    },
    loseSessionResponse: () => {
      loseSessionResponse = true;
    },
    failReadOfExistingRun: () => {
      sessionExists = true;
      run = {
        id: 'r1',
        sessionId: 's1',
        input: title,
        status: 'waiting_approval',
        lastSeq: 3,
        createdAt,
      };
      failHistoryRead = true;
    },
  };
}

it('取出片段里的演示凭据并立即从 URL 清除', () => {
  history.replaceState({}, '', '/?view=1#token=temporary-key&keep=panel');
  expect(readAdmissionToken(location, history)).toBe('temporary-key');
  expect(location.search).toBe('?view=1');
  expect(location.hash).toBe('#keep=panel');
  expect(readAdmissionToken(location, history)).toBe('');
});

it('新会话无需订阅确认即可发起差旅，并能批准、查看引用和定位历史事件', async () => {
  const gateway = simulatedGateway();
  const user = userEvent.setup();
  render(<App initialToken="test-key" />);

  await user.click(await screen.findByRole('button', { name: '新建会话' }));
  await user.click(screen.getByRole('button', { name: '创建会话' }));
  await user.click(screen.getByRole('button', { name: '发起运行' }));

  await screen.findByRole('button', { name: '批准保存笔记' });
  const request = gateway.requests.find(
    ({ path, method }) => path === '/v1/runs' && method === 'POST',
  );
  expect(request?.body).toEqual({
    sessionId: 's1',
    input: '[[scenario:travel-note]] 请核对上海差旅住宿费，并保存核对笔记。',
  });
  expect(request?.key).toBeTruthy();
  const amounts = screen.getByRole('complementary', { name: '金额与制度' });
  expect(amounts.textContent).toContain('680 元');
  expect(amounts.textContent).toContain('650 元');
  expect(amounts.textContent).toContain('30 元');
  await user.click(within(amounts).getByRole('button', { name: '查看示例原文' }));
  expect(screen.getByRole('heading', { name: '引用原文' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '返回运行' }));

  await waitFor(() =>
    expect(SocketStub.current?.sent.some((message) => message.includes('run:r1'))).toBe(true),
  );
  await user.click(screen.getByRole('button', { name: '批准保存笔记' }));
  await screen.findByRole('heading', { name: '已保存笔记「上海差旅费用核对」' });
  const replies = screen.getByLabelText('Agent 回复');
  expect(replies.textContent).toBe('独立回复保留');
  await user.click(screen.getByRole('button', { name: '回放运行' }));
  await user.click(screen.getByRole('button', { name: /03.*请求人工审批/ }));
  expect(screen.getByRole('region', { name: '事件详情' }).textContent).toContain(
    '当时状态：待审批',
  );
  expect(screen.queryByRole('button', { name: '批准保存笔记' })).toBeNull();
  await user.click(screen.getByRole('button', { name: /生成回复.*2 个片段/ }));
  await user.selectOptions(screen.getByRole('combobox', { name: '片段序号' }), '5');
  expect(screen.getByRole('region', { name: '事件详情' }).textContent).toContain('第 5 条事件');
});

it('一键差旅遇到 429 时保留会话和同一个运行幂等键', async () => {
  const gateway = simulatedGateway();
  gateway.limit();
  const user = userEvent.setup();
  render(<App initialToken="test-key" />);
  await user.click(await screen.findByRole('button', { name: '演示差旅审批' }));
  expect(await screen.findByText('操作过于频繁')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByRole('button', { name: '拒绝保存' });
  const sessions = gateway.requests.filter(
    ({ path, method }) => path === '/v1/sessions' && method === 'POST',
  );
  const runs = gateway.requests.filter(
    ({ path, method }) => path === '/v1/runs' && method === 'POST',
  );
  expect(sessions).toHaveLength(1);
  expect(runs).toHaveLength(2);
  expect(runs[0]?.key).toBe(runs[1]?.key);
  await waitFor(() =>
    expect(SocketStub.current?.sent.some((message) => message.includes('run:r1'))).toBe(true),
  );
  await user.click(screen.getByRole('button', { name: '拒绝保存' }));
  await screen.findByRole('heading', { name: '笔记未保存' });
  expect(screen.getByText('未执行 · 已拒绝')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '继续会话' }));
  await user.clear(screen.getByRole('textbox', { name: '任务内容' }));
  await user.type(screen.getByRole('textbox', { name: '任务内容' }), '执行下一条任务');
  await user.click(screen.getByRole('button', { name: '发起运行' }));
  await user.click(await screen.findByRole('button', { name: '取消运行' }));
  expect(await screen.findByRole('option', { name: /已取消.*执行下一条任务/ })).toBeTruthy();
  expect(screen.getByRole('option', { name: /已完成.*请核对上海差旅/ })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '任务内容' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '已取消' })).toBeNull();
});

it('新建会话回包丢失后沿用原键，新建另一条同名会话时换键', async () => {
  const gateway = simulatedGateway();
  gateway.loseSessionResponse();
  const user = userEvent.setup();
  render(<App initialToken="test-key" />);

  await user.click(await screen.findByRole('button', { name: '新建会话' }));
  await user.click(screen.getByRole('button', { name: '创建会话' }));
  await user.click(await screen.findByRole('button', { name: '重试' }));
  await screen.findByRole('button', { name: '发起运行' });

  gateway.loseSessionResponse();
  await user.click(screen.getByRole('button', { name: '会话与运行' }));
  await user.click(screen.getByRole('button', { name: '新建会话' }));
  await user.click(screen.getByRole('button', { name: '创建会话' }));
  await screen.findByRole('button', { name: '重试' });

  await user.click(screen.getByRole('button', { name: '会话与运行' }));
  await user.click(screen.getByRole('button', { name: '新建会话' }));
  await user.click(screen.getByRole('button', { name: '创建会话' }));
  await screen.findByRole('button', { name: '发起运行' });

  const requests = gateway.requests.filter(
    ({ path, method }) => path === '/v1/sessions' && method === 'POST',
  );
  expect(requests).toHaveLength(4);
  expect(requests[0]?.key).toBeTruthy();
  expect(requests[1]?.key).toBe(requests[0]?.key);
  expect(requests[2]?.key).not.toBe(requests[0]?.key);
  expect(requests[3]?.key).not.toBe(requests[2]?.key);
});

it('会话历史读取失败时不出现空白发起表单，重试后展示原运行', async () => {
  const gateway = simulatedGateway();
  gateway.failReadOfExistingRun();
  const user = userEvent.setup();
  render(<App initialToken="test-key" />);

  await user.click(await screen.findByRole('button', { name: /打开会话/ }));
  expect(await screen.findByText('无法加载运行记录。')).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: '任务内容' })).toBeNull();
  const recent = screen.getByRole('navigation', { name: '最近会话' });
  await user.click(within(recent).getByRole('button', { name: /上海差旅费用核对/ }));
  await user.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByRole('button', { name: '批准保存笔记' })).toBeTruthy();
  expect(screen.queryByText('无法加载运行记录。')).toBeNull();
});

it('手工凭据无效时可返回重新连接表单', async () => {
  const gateway = simulatedGateway();
  gateway.deny();
  render(<App />);
  fireEvent.change(screen.getByLabelText('演示凭据'), { target: { value: 'old-key' } });
  fireEvent.click(screen.getByRole('button', { name: '连接工作区' }));
  expect(await screen.findByText('演示凭据无效或已过期')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '更换演示凭据' }));
  expect(screen.getByLabelText('演示凭据')).toBeTruthy();
});

it('中断后保留已收到的回复，可以编辑原请求并发起普通任务', async () => {
  const gateway = simulatedGateway();
  const user = userEvent.setup();
  render(<App initialToken="test-key" />);
  await user.click(await screen.findByRole('button', { name: '新建会话' }));
  await user.click(screen.getByRole('button', { name: '创建会话' }));
  const input = '生成汇总 [[scenario:stream-cut]]';
  fireEvent.change(screen.getByRole('textbox', { name: '任务内容' }), { target: { value: input } });
  await user.click(screen.getByRole('button', { name: '发起运行' }));

  expect(await screen.findByText('已经收到的回复')).toBeTruthy();
  expect(screen.getByText('TypeError: terminated').closest('details')?.open).toBe(false);
  await user.click(screen.getByRole('button', { name: '编辑任务' }));
  const draft = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '任务内容' });
  expect(draft.value).toBe(input);
  fireEvent.change(draft, { target: { value: '生成汇总' } });
  await user.click(screen.getByRole('button', { name: '发起运行' }));
  await screen.findByRole('button', { name: '取消运行' });

  expect(
    gateway.requests.filter(({ path, method }) => path === '/v1/runs' && method === 'POST').at(-1)
      ?.body,
  ).toEqual({ sessionId: 's1', input: '生成汇总' });
});

it('首页平台入口如实显示尚未订阅会话', async () => {
  simulatedGateway();
  const user = userEvent.setup();
  render(<App initialToken="test-key" />);
  const nav = screen.getByRole('navigation', { name: '工作区导航' });
  await screen.findByRole('heading', { name: '运营工作区', level: 1 });
  await user.click(within(nav).getByRole('button', { name: '平台与权限' }));
  expect(screen.getByText('运营工作区 · 未订阅会话')).toBeTruthy();
  expect(screen.queryByText('正在连接')).toBeNull();
  expect(SocketStub.current).toBeUndefined();
});

it('普通任务用结果标题和状态徽标分别展示内容及状态', () => {
  const output = '任务的完整结果';
  render(
    <RunView
      title="业务汇总"
      run={{
        id: 'r1',
        sessionId: 's1',
        input: '汇总数据',
        createdAt,
        status: 'completed',
        lastSeq: 2,
      }}
      events={[
        {
          runId: 'r1',
          seq: 1,
          eventType: 'message.completed',
          occurredAt: createdAt,
          data: { message_id: 'm', content: output },
        },
        {
          runId: 'r1',
          seq: 2,
          eventType: 'run.completed',
          occurredAt: createdAt,
          data: { output },
        },
      ]}
      busy={false}
      decide={vi.fn()}
      cancel={vi.fn()}
      retry={vi.fn()}
      compose={vi.fn()}
    />,
  );
  expect(screen.getByRole('heading', { name: '运行结果' })).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('已完成');
  expect(screen.getAllByText(output)).toHaveLength(1);
});
