// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { Stage12AgentProject } from '@mll/contracts';
import { readAdmissionToken } from '../src/admission';
import { createApi } from '../src/api';
import type { Run } from '../src/api';
import { App } from '../src/App';
import { RunView } from '../src/RunView';

const createdAt = '2026-01-01T09:41:02.000Z';
const title = '上海差旅费用核对';
const content =
  '上海住宿 680 元/晚，上限 650 元/晚，超出 30 元，需补充超标说明。\n' +
  '依据：《差旅管理办法》第 4.2 条（示例资料）。';

const project: Stage12AgentProject = {
  id: 'travel-project',
  workspaceId: 'workspace',
  name: '差旅核对助手',
  draft: { instructions: '检查超标原因。', tools: ['calculator'] },
  activeVersion: 1,
  revision: 2,
  versions: [
    { version: 1, instructions: '检查超标原因。', tools: ['calculator'], createdAt },
    { version: 2, instructions: '记录复核结果。', tools: ['calculator', 'save_note'], createdAt },
  ],
  releases: [{ action: 'publish', version: 1, createdAt }],
  createdAt,
  updatedAt: createdAt,
};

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

function enableDialogs() {
  const saved = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = true;
      },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = false;
      },
    },
  });
  return () => {
    for (const name of ['showModal', 'close']) {
      const descriptor = saved[name];
      if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
      else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
    }
  };
}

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

function g7Gateway(workspaceName = '运营中心') {
  const workspace = { id: 'workspace', name: workspaceName };
  const alternate = { id: 'other-area', name: '运营中心' };
  const tenant = { id: 'tenant-a', name: '晴川商旅', canWrite: true };
  const otherTenant = { id: 'tenant-b', name: '海岬商贸', canWrite: true };
  const session = { id: 's1', title: '旧范围会话', workspaceId: workspace.id, createdAt };
  const otherSession = { id: 's2', title: '海岬会话', workspaceId: alternate.id, createdAt };
  let sessionExists = true;
  let defaultReadable = true;
  let otherReadable = true;
  let failSwitch = false;
  let failCreate = false;
  let recovered = false;
  let ticketDenied = false;
  let activeVersion = 1;
  const runs: Run[] = [];
  const creates: { key: string | null; body: unknown }[] = [];
  vi.stubGlobal('WebSocket', SocketStub);
  const gateway = vi.fn(async (url: string, init: RequestInit) => {
    await Promise.resolve();
    const path = new URL(url, 'http://localhost');
    const headers = new Headers(init.headers);
    const other = headers.get('X-Stage12-Tenant') === otherTenant.id;
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    switch (path.pathname) {
      case '/v1/tenants':
        return Response.json({
          defaultTenantId: tenant.id,
          tenants: [...(defaultReadable ? [tenant] : []), ...(otherReadable ? [otherTenant] : [])],
        });
      case '/v1/workspaces':
        if (!defaultReadable && !other) return Response.json({}, { status: 403 });
        return Response.json({ workspaces: [other ? alternate : workspace] });
      case '/v1/agent-projects':
        if (path.searchParams.has('projectId')) {
          return Response.json({ project: { ...project, activeVersion } });
        }
        return Response.json({
          canWrite: true,
          projects: other
            ? []
            : [
                {
                  ...project,
                  versions: undefined,
                  releases: undefined,
                  activeVersion,
                  active: project.versions.find((item) => item.version === activeVersion),
                },
              ],
        });
      case '/v1/sessions':
        if (init.method === 'POST') {
          sessionExists = true;
          const { title } = body as { title: string };
          return Response.json({ session: { ...session, title } }, { status: 201 });
        }
        if (other && failSwitch) return Response.json({}, { status: 503 });
        return Response.json({ sessions: other ? [otherSession] : sessionExists ? [session] : [] });
      case '/v1/tasks':
        return Response.json({ tasks: [], canWrite: true, canApprove: true });
      case '/v1/enterprise':
        return Response.json({
          connector: {
            connectorId: 'connector',
            status: 'connected',
            createdAt,
            updatedAt: createdAt,
          },
          receipts: [],
          canWrite: true,
          canReplay: true,
        });
      case '/v1/knowledge/documents':
        return Response.json({ documents: [], canWrite: true });
      case '/v1/tickets':
        if (ticketDenied) return Response.json({}, { status: 401 });
        return Response.json({ ticket: 'fixture-ticket', expires_at: createdAt });
      case '/v1/runs': {
        if (init.method !== 'POST') return Response.json({ runs: other ? [] : runs });
        creates.push({ key: headers.get('Idempotency-Key'), body });
        if (recovered) {
          recovered = false;
          runs.push({
            id: 'run-lost',
            sessionId: session.id,
            input: '丢失响应的提交',
            status: 'completed',
            lastSeq: 1,
            createdAt,
          });
          return Response.json(
            {
              error: {
                code: 'idempotency_conflict',
                message: '上一次提交已经恢复，请先查看它的结果，再决定是否提交这一次',
                retryable: false,
                requestId: 'request',
                details: { reason: 'run_recovered', runId: 'run-lost' },
              },
            },
            { status: 409 },
          );
        }
        if (failCreate) {
          failCreate = false;
          return Response.json({}, { status: 503 });
        }
        const { input, projectId } = body as { input: string; projectId?: string };
        const version = project.versions.find((item) => item.version === activeVersion)!;
        const run: Run = {
          id: `run-${runs.length + 1}`,
          sessionId: session.id,
          input,
          status: 'completed',
          lastSeq: 1,
          createdAt,
          ...(projectId === project.id && {
            agentSnapshot: {
              projectId: project.id,
              projectName: project.name,
              version: version.version,
              instructions: version.instructions,
              tools: version.tools,
            },
          }),
        };
        runs.push(run);
        return Response.json({ run }, { status: 201 });
      }
      case '/v1/runs/run-lost':
        return Response.json({ run: runs.find(({ id }) => id === 'run-lost') });
      default:
        if (path.pathname.endsWith('/events')) {
          return Response.json({
            events: [
              {
                version: 1,
                eventId: 'run-event',
                seq: 1,
                eventType: 'run.completed',
                occurredAt: createdAt,
                requestId: 'request',
                tenantId: tenant.id,
                runId: path.pathname.split('/')[3],
                data: { output: '超出标准 30 元。' },
              },
            ],
          });
        }
        return Response.json({}, { status: 404 });
    }
  });
  vi.stubGlobal('fetch', gateway);
  return {
    creates,
    gateway,
    recoverOnNextCreate: () => {
      recovered = true;
    },
    denyTickets: () => {
      ticketDenied = true;
    },
    failNextCreate: () => {
      failCreate = true;
    },
    publish: (version: number) => {
      activeVersion = version;
    },
    setSwitchFailure: (value: boolean) => {
      failSwitch = value;
    },
    withoutSession: () => {
      sessionExists = false;
    },
    denyDefault: () => {
      defaultReadable = false;
    },
    denyAll: () => {
      defaultReadable = false;
      otherReadable = false;
    },
  };
}

it('同一个项目请求失败后复用原键，运行详情与回放使用服务端固定的版本和工具', async () => {
  const user = userEvent.setup();
  const gateway = g7Gateway();
  render(<App initialToken="fixture-key" />);
  await user.click(await screen.findByRole('button', { name: /打开会话.*旧范围会话/ }));
  await screen.findByRole('option', { name: '差旅核对助手 v1' });
  await user.selectOptions(screen.getByLabelText('Agent 项目'), project.id);
  await user.type(screen.getByRole('textbox', { name: '任务内容' }), '核对住宿费');
  gateway.publish(2);
  gateway.failNextCreate();
  await user.click(screen.getByRole('button', { name: '发起运行' }));
  await user.click(await screen.findByRole('button', { name: '重试' }));
  expect(gateway.creates).toHaveLength(2);
  expect(gateway.creates[1]).toEqual(gateway.creates[0]);
  expect(gateway.creates[1]?.body).toEqual({
    sessionId: 's1',
    input: '核对住宿费',
    projectId: project.id,
  });
  const snapshot = await screen.findByRole('region', { name: '运行版本' });
  expect(within(snapshot).getByRole('heading', { name: '差旅核对助手 v2' })).toBeTruthy();
  expect(within(snapshot).getByText('计算器、保存笔记')).toBeTruthy();

  gateway.publish(1);
  await user.click(await screen.findByRole('button', { name: '回放运行' }));
  expect(await screen.findByRole('heading', { name: '运行回放' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '差旅核对助手 v2' })).toBeTruthy();
  expect(screen.getByText('记录复核结果。')).toBeTruthy();

  await user.click(screen.getByRole('button', { name: '发起新运行' }));
  await screen.findByRole('option', { name: '差旅核对助手 v1' });
  await user.selectOptions(screen.getByLabelText('Agent 项目'), project.id);
  await user.type(screen.getByRole('textbox', { name: '任务内容' }), '核对另一笔费用');
  await user.click(screen.getByRole('button', { name: '发起运行' }));
  expect(await screen.findByRole('heading', { name: '差旅核对助手 v1' })).toBeTruthy();
  expect(gateway.creates[2]?.key).not.toBe(gateway.creates[0]?.key);
});

it('新会话可绑定发布项目，切到项目页前保留未提交的运行草稿', async () => {
  const restore = enableDialogs();
  try {
    const user = userEvent.setup();
    const gateway = g7Gateway();
    gateway.withoutSession();
    render(<App initialToken="fixture-key" />);
    const side = screen.getByRole('navigation', { name: '工作区导航' });
    const projectsEntry = within(side).getByRole<HTMLButtonElement>('button', {
      name: 'Agent 项目',
    });
    await waitFor(() => expect(projectsEntry.disabled).toBe(false));
    await user.click(projectsEntry);
    await user.click(await screen.findByRole('button', { name: '用于新运行' }));
    await user.click(await screen.findByRole('button', { name: '新建会话' }));
    await user.click(screen.getByRole('button', { name: '创建会话' }));
    await screen.findByRole('option', { name: '差旅核对助手 v1' });
    expect(screen.getByLabelText<HTMLSelectElement>('Agent 项目').value).toBe(project.id);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '任务内容' });
    await user.type(input, '另算费用');
    await user.click(within(side).getByRole('button', { name: 'Agent 项目' }));
    const dialog = screen.getByRole('dialog', { name: '离开编辑？' });
    await user.click(within(dialog).getByRole('button', { name: '继续编辑' }));
    expect(input.value).toContain('另算费用');
    await user.click(screen.getByRole('button', { name: '发起运行' }));
    await screen.findByRole('heading', { name: '差旅核对助手 v1' });
    expect(gateway.creates[0]?.body).toMatchObject({ projectId: project.id });

    await user.click(screen.getByRole('button', { name: '查看当前项目' }));
    const details = await screen.findByRole('region', { name: '项目详情' });
    await user.click(within(details).getByRole('button', { name: '编辑草稿' }));
    const instructions = screen.getByRole<HTMLTextAreaElement>('textbox', { name: /运行指令/ });
    await user.type(instructions, '保留待存草稿。');
    await user.click(within(side).getByRole('button', { name: '会话与运行' }));
    const leavingProject = screen.getByRole('dialog', { name: '离开编辑？' });
    await user.click(within(leavingProject).getByRole('button', { name: '继续编辑' }));
    expect(instructions.value).toContain('保留待存草稿。');
    await user.click(within(side).getByRole('button', { name: '会话与运行' }));
    await user.click(screen.getByRole('button', { name: '放弃修改并离开' }));
    expect(await screen.findByRole('heading', { name: '运营中心', level: 1 })).toBeTruthy();
    expect(screen.queryByText('已选 Agent 项目。打开或新建会话后即可发起运行。')).toBeNull();
  } finally {
    cleanup();
    restore();
  }
});

it('从顶栏切换失败时保留原工作区和输入，成功后退出旧订阅并用另一个租户读取', async () => {
  const restore = enableDialogs();
  try {
    const user = userEvent.setup();
    const gateway = g7Gateway();
    gateway.setSwitchFailure(true);
    render(<App initialToken="fixture-key" />);
    await user.click(await screen.findByRole('button', { name: /打开会话.*旧范围会话/ }));
    const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '任务内容' });
    await user.type(input, '尚未提交');
    await waitFor(() => expect(SocketStub.current).toBeDefined());
    const oldSocket = SocketStub.current;

    await user.click(
      within(screen.getByRole('banner', { name: '工作台顶栏' })).getByRole('button', {
        name: '切换空间',
      }),
    );
    await user.click(await screen.findByRole('button', { name: '切换到 海岬商贸 / 运营中心' }));
    await user.click(screen.getByRole('button', { name: '放弃修改并切换' }));
    await screen.findByText('未能切换空间');
    expect(input.value).toBe('尚未提交');
    expect(oldSocket?.readyState).toBe(1);

    gateway.setSwitchFailure(false);
    await user.click(screen.getByRole('button', { name: '重试切换' }));
    await user.click(screen.getByRole('button', { name: '放弃修改并切换' }));
    expect(await screen.findByRole('heading', { name: '海岬会话' })).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: '切换空间', description: '海岬商贸 / 运营中心' }),
    );
    expect(screen.queryByText('旧范围会话')).toBeNull();
    expect(oldSocket?.readyState).toBe(3);
    expect(
      gateway.gateway.mock.calls.some(
        ([path, init]) =>
          path === '/v1/sessions?workspaceId=other-area' &&
          new Headers(init.headers).get('X-Stage12-Tenant') === 'tenant-b',
      ),
    ).toBe(true);
  } finally {
    cleanup();
    restore();
  }
});

it('会话、项目及知识视图共用最右侧唯一的空间切换入口', async () => {
  const user = userEvent.setup();
  const workspaceName = '华东差旅核对'.repeat(8);
  const scopePath = `晴川商旅 / ${workspaceName}`;
  g7Gateway(workspaceName);
  render(<App initialToken="fixture-key" />);
  const trigger = await screen.findByRole('button', {
    name: '切换空间',
    description: scopePath,
  });
  const main = within(screen.getByRole('main'));
  expect(main.getByText('晴川商旅')).toBeTruthy();
  expect(main.getByRole('heading', { name: workspaceName, level: 1 })).toBeTruthy();
  expect(main.queryByText(scopePath)).toBeNull();
  const header = screen.getByRole('banner', { name: '工作台顶栏' });
  expect(header.lastElementChild).toBe(trigger);
  expect(trigger.previousElementSibling?.textContent).toBe('本地演示');
  expect(screen.getAllByRole('button', { name: '切换空间' })).toEqual([trigger]);
  const sidebar = screen.getByRole('complementary', { name: '工作区' });
  expect(within(sidebar).queryByText('晴川商旅')).toBeNull();

  const nav = within(sidebar).getByRole('navigation', { name: '工作区导航' });
  await user.click(within(nav).getByRole('button', { name: 'Agent 项目' }));
  await screen.findByRole('heading', { name: 'Agent 项目' });
  expect(screen.getAllByRole('button', { name: '切换空间' })).toEqual([trigger]);
  await user.click(within(nav).getByRole('button', { name: '知识库' }));
  expect(main.getByText(scopePath)).toBeTruthy();
  expect(header.lastElementChild).toBe(trigger);
  expect(within(header).queryByRole('button', { name: '返回工作台' })).toBeNull();
  expect(screen.getAllByRole('button', { name: '切换空间' })).toEqual([trigger]);
});

it('默认租户不可读时直接进入首个有权读取的租户', async () => {
  const gateway = g7Gateway();
  gateway.denyDefault();
  render(<App initialToken="fixture-key" />);
  expect(await screen.findByRole('heading', { name: '海岬会话' })).toBeTruthy();
  const workspaceRequests = gateway.gateway.mock.calls.filter(
    ([path]) => path === '/v1/workspaces',
  );
  expect(workspaceRequests).toHaveLength(1);
  expect(new Headers(workspaceRequests[0]?.[1].headers).get('X-Stage12-Tenant')).toBe('tenant-b');
});

it('没有可读租户时保留切换入口，不加载工作区业务数据', async () => {
  const gateway = g7Gateway();
  gateway.denyAll();
  render(<App initialToken="fixture-key" />);
  expect(await screen.findByRole('heading', { name: '暂无可访问的租户' })).toBeTruthy();
  expect(gateway.gateway.mock.calls.map(([path]) => path)).toEqual(['/v1/tenants']);
  expect(
    within(screen.getByRole('banner', { name: '工作台顶栏' })).getByRole<HTMLButtonElement>(
      'button',
      { name: '切换空间' },
    ).disabled,
  ).toBe(false);
});

it('将工作区、项目写入、会话票据与发起运行绑定到 API 实例选择的租户', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue({} as Response);
  fetcher.mockImplementation(() =>
    Promise.resolve(Response.json({ project, workspace: { id: 'ops', name: '华东报销' } })),
  );
  const api = createApi('fixture-key', fetcher, 'tenant-b');
  await api.createWorkspace('华东报销');
  await api.createProject('ops', project.name, project.draft);
  await api.saveDraft(project.id, 1, project.draft);
  await api.publishProject(project.id, 2);
  await api.rollbackProject(project.id, 3, 1);
  await api.createTicket();
  await api.createRun('s1', '输入', 'once', undefined, project.id);
  await api.createRun(
    's1',
    { answerId: 'a1', title: '知识库' },
    'knowledge',
    undefined,
    project.id,
  );
  expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
    '/v1/workspaces',
    '/v1/agent-projects',
    '/v1/agent-projects/travel-project/draft',
    '/v1/agent-projects/travel-project/publish',
    '/v1/agent-projects/travel-project/rollback',
    '/v1/tickets',
    '/v1/runs',
    '/v1/runs',
  ]);
  for (const [, init] of fetcher.mock.calls) {
    expect(new Headers(init?.headers).get('X-Stage12-Tenant')).toBe('tenant-b');
  }
  expect(fetcher.mock.calls[6]?.[1]?.body).toBe(
    JSON.stringify({ sessionId: 's1', input: '输入', projectId: project.id }),
  );
  expect(fetcher.mock.calls[7]?.[1]?.body).toBe(
    JSON.stringify({ sessionId: 's1', knowledge: { answerId: 'a1', title: '知识库' } }),
  );
});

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
  await screen.findByRole('heading', { name: '运营中心', level: 1 });
  await user.click(within(nav).getByRole('button', { name: '平台与权限' }));
  expect(screen.getByText('运营中心 · 未订阅会话')).toBeTruthy();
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

const spaceTrigger = () =>
  within(screen.getByRole('banner', { name: '工作台顶栏' })).getByRole<HTMLButtonElement>(
    'button',
    { name: '切换空间' },
  );
const navigationButton = (name: string) =>
  within(screen.getByRole('navigation', { name: '工作区导航' })).getByRole<HTMLButtonElement>(
    'button',
    { name },
  );

it.each([
  {
    form: '任务',
    entry: '任务中心',
    keptAcrossPages: true,
    fill: async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(await screen.findByRole('button', { name: '新建工单计划' }));
      await user.type(screen.getByRole('textbox', { name: '工单标题' }), '补充');
      return screen.getByRole('textbox', { name: '工单标题' });
    },
  },
  {
    form: '企业投递',
    entry: '企业连接器',
    keptAcrossPages: true,
    fill: async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(await screen.findByRole('button', { name: '新建投递' }));
      await user.click(screen.getByRole('radio', { name: '已驳回' }));
      return screen.getByRole('radio', { name: '已驳回' });
    },
  },
  {
    form: '知识库导入',
    entry: '知识库',
    keptAcrossPages: false,
    fill: async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(await screen.findByRole('button', { name: '导入第一份资料' }));
      await user.type(screen.getByRole('textbox', { name: '资料标题' }), '未保存');
      return screen.getByRole('textbox', { name: '资料标题' });
    },
  },
])('$form 表单有未保存内容时，切换空间前要求确认', async ({ entry, keptAcrossPages, fill }) => {
  const restore = enableDialogs();
  try {
    const user = userEvent.setup();
    g7Gateway();
    render(<App initialToken="fixture-key" />);
    await waitFor(() => expect(navigationButton(entry).disabled).toBe(false));
    await user.click(navigationButton(entry));
    const field = await fill(user);

    await user.click(spaceTrigger());
    await user.click(await screen.findByRole('button', { name: '切换到 海岬商贸 / 运营中心' }));
    expect(screen.getByText('还有未保存的修改')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(field.isConnected).toBe(true);

    await user.click(navigationButton('平台与权限'));
    if (keptAcrossPages) {
      expect(screen.queryByRole('dialog', { name: '离开编辑？' })).toBeNull();
      await user.click(screen.getByRole('button', { name: '更换演示凭据' }));
    }
    const leaving = screen.getByRole('dialog', { name: '离开编辑？' });
    await user.click(within(leaving).getByRole('button', { name: '继续编辑' }));
    if (keptAcrossPages) await user.click(navigationButton(entry));
    expect(field.isConnected).toBe(true);
    expect(field.closest('[hidden]')).toBeNull();
  } finally {
    cleanup();
    restore();
  }
});

it('重填提交时找回上一次的运行，可以打开它，放弃前保留正在填写的内容', async () => {
  const restore = enableDialogs();
  try {
    const user = userEvent.setup();
    const gateway = g7Gateway();
    gateway.recoverOnNextCreate();
    render(<App initialToken="fixture-key" />);
    await user.click(await screen.findByRole('button', { name: /打开会话.*旧范围会话/ }));
    const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '任务内容' });
    await user.type(input, '重新填写的提交');
    await user.click(screen.getByRole('button', { name: '发起运行' }));
    expect(await screen.findByText('上一次提交已恢复')).toBeTruthy();
    expect(input.value).toBe('重新填写的提交');

    await user.click(screen.getByRole('button', { name: '查看恢复的运行' }));
    await user.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(input.value).toBe('重新填写的提交');
    await user.click(screen.getByRole('button', { name: '查看恢复的运行' }));
    await user.click(screen.getByRole('button', { name: '放弃修改并离开' }));
    expect(await screen.findByRole('heading', { name: '运行结果' })).toBeTruthy();
    expect(screen.queryByText('上一次提交已恢复')).toBeNull();
    expect(gateway.creates).toHaveLength(1);
  } finally {
    cleanup();
    restore();
  }
});

it('会话有新的运行时保留正在填写的内容', async () => {
  const restore = enableDialogs();
  try {
    const user = userEvent.setup();
    const gateway = g7Gateway();
    gateway.recoverOnNextCreate();
    render(<App initialToken="fixture-key" />);
    await user.click(await screen.findByRole('button', { name: /打开会话.*旧范围会话/ }));
    const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '任务内容' });
    await user.type(input, '重新填写的提交');
    await user.click(screen.getByRole('button', { name: '发起运行' }));
    await screen.findByText('上一次提交已恢复');
    await waitFor(() =>
      expect(SocketStub.current?.sent.some((frame) => frame.includes('session:s1'))).toBe(true),
    );
    const subscription = JSON.parse(SocketStub.current!.sent[0]!) as { id: string };
    act(() => {
      SocketStub.current?.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({
            type: 'event',
            id: subscription.id,
            seq: 1,
            event: 'run.created',
            at: createdAt,
            data: { run_id: 'run-lost' },
          }),
        }),
      );
    });
    expect(await screen.findByText('会话有新的运行')).toBeTruthy();
    expect(input.isConnected).toBe(true);
    expect(input.value).toBe('重新填写的提交');
    await user.click(screen.getByRole('button', { name: '发起运行' }));
    expect(await screen.findByRole('heading', { name: '运行结果' })).toBeTruthy();
    expect(gateway.creates).toHaveLength(2);
  } finally {
    cleanup();
    restore();
  }
});

it('凭据到期后实时连接被关闭，换票被拒绝时提示更换凭据', async () => {
  const user = userEvent.setup();
  const gateway = g7Gateway();
  render(<App initialToken="fixture-key" />);
  await user.click(await screen.findByRole('button', { name: /打开会话.*旧范围会话/ }));
  await waitFor(() => expect(SocketStub.current).toBeDefined());
  gateway.denyTickets();
  act(() => {
    SocketStub.current?.dispatchEvent(Object.assign(new Event('close'), { code: 4401 }));
  });
  expect(await screen.findByText('演示凭据无效或已过期', {}, { timeout: 3000 })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '更换演示凭据' }));
  expect(screen.getByLabelText('演示凭据')).toBeTruthy();
});
