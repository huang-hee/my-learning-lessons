// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  Stage12EnterpriseDelivery,
  Stage12EnterpriseOverview,
  Stage12EnterpriseReceipt,
  Stage12TaskSummary,
} from '@mll/contracts';
import { ApiError, createApi } from '../src/api';
import type { EnterpriseApi, TaskApi } from '../src/api';
import { EnterpriseConnector } from '../src/EnterpriseConnector';

const workspaceId = 'workspace';
const createdAt = '2026-01-01T09:41:02.000Z';
const connector = { name: '华东审批中心', connectedAt: createdAt } as const;
const initialDelivery: Stage12EnterpriseDelivery = {
  deliveryId: 'first-delivery',
  round: 1,
  requestId: 'first-request',
  status: 'pending',
  createdAt,
  attempts: [],
};
const first: Stage12EnterpriseReceipt = {
  eventId: 'first-event',
  workspaceId,
  runId: null,
  ticketId: 'WO-1001',
  title: '上海住宿超标复核',
  externalId: 'INC-123',
  customerId: 'CRM-042',
  decision: 'APPROVED',
  scenario: 'always_fail',
  traceId: '1234567890abcdef1234567890abcdef',
  createdAt,
  localStatus: 'pending',
  deliveries: [initialDelivery],
  audit: [],
};
const failedAttempts = Array.from({ length: 3 }, (_, index) => ({
  attempt: index + 1,
  occurredAt: '2026-01-01T09:41:05.000Z',
  httpStatus: 503,
  message: '工作台暂时无法接收回执',
}));
const dead: Stage12EnterpriseReceipt = {
  ...first,
  deliveries: [{ ...initialDelivery, status: 'dead_letter', attempts: failedAttempts }],
};
const success: Stage12EnterpriseReceipt = {
  ...dead,
  localStatus: 'approved',
  deliveries: [
    ...dead.deliveries,
    {
      ...initialDelivery,
      deliveryId: 'replay-delivery',
      requestId: 'replay-request',
      round: 2,
      status: 'delivered',
      attempts: [{ attempt: 1, occurredAt: createdAt, httpStatus: 200, message: '接收成功' }],
    },
  ],
  audit: [{ requestId: 'audit-request', occurredAt: createdAt, message: '已同步企业批准结果' }],
};
const overview: Stage12EnterpriseOverview = {
  connector,
  receipts: [],
  canWrite: true,
  canReplay: true,
};
const completed: Stage12TaskSummary = {
  runId: 'task-run',
  workspaceId,
  title: '已完成的真实工单',
  scenario: 'normal',
  status: 'succeeded',
  createdAt,
  updatedAt: createdAt,
  jobId: 'job-1',
  ticketId: 'WO-2201',
};

function stub(list = overview) {
  return {
    getEnterprise: vi.fn<EnterpriseApi['getEnterprise']>().mockResolvedValue(list),
    connectEnterprise: vi.fn<EnterpriseApi['connectEnterprise']>().mockResolvedValue(connector),
    createEnterpriseReceipt: vi
      .fn<EnterpriseApi['createEnterpriseReceipt']>()
      .mockResolvedValue(first),
    replayEnterpriseReceipt: vi
      .fn<EnterpriseApi['replayEnterpriseReceipt']>()
      .mockResolvedValue(success),
    listTasks: vi.fn<TaskApi['listTasks']>().mockResolvedValue({
      canWrite: true,
      canApprove: true,
      tasks: [
        completed,
        { ...completed, runId: 'other', workspaceId: 'another', title: '别的工作区' },
        { ...completed, runId: 'queued', status: 'queued', title: '未完成的工单' },
        { ...completed, runId: 'missing', ticketId: null, title: '无编号的工单' },
      ],
    }),
  };
}

function mount(api: ReturnType<typeof stub>, changeToken = vi.fn()) {
  return render(
    <EnterpriseConnector
      api={api}
      workspaceId={workspaceId}
      active
      back={vi.fn()}
      changeToken={changeToken}
    />,
  );
}

beforeEach(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.removeAttribute('open');
      },
    },
  });
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

it('通过同源企业 API 发送真实路径、参数与幂等键', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(overview))
    .mockResolvedValueOnce(Response.json({ connector }))
    .mockResolvedValueOnce(Response.json({ receipt: first }, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ receipt: success }));
  const api = createApi('demo', fetcher);
  const body = { workspaceId, runId: null, decision: 'APPROVED', scenario: 'normal' } as const;
  const replay = { workspaceId, deliveryId: initialDelivery.deliveryId };
  await expect(api.getEnterprise('ops & 工作区')).resolves.toEqual(overview);
  await expect(api.connectEnterprise(workspaceId, 'connect-key')).resolves.toEqual(connector);
  await expect(api.createEnterpriseReceipt(body, 'create-key')).resolves.toEqual(first);
  await expect(api.replayEnterpriseReceipt(first.eventId, replay, 'replay-key')).resolves.toEqual(
    success,
  );

  expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
    '/v1/enterprise?workspaceId=ops+%26+%E5%B7%A5%E4%BD%9C%E5%8C%BA',
    '/v1/enterprise/connect',
    '/v1/enterprise/receipts',
    '/v1/enterprise/receipts/first-event/replay',
  ]);
  const writes = fetcher.mock.calls.slice(1).map(([, init]) => ({
    method: init?.method,
    body: init?.body,
    key: new Headers(init?.headers).get('Idempotency-Key'),
    auth: new Headers(init?.headers).get('Authorization'),
  }));
  expect(writes).toEqual([
    {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
      key: 'connect-key',
      auth: 'Bearer demo',
    },
    { method: 'POST', body: JSON.stringify(body), key: 'create-key', auth: 'Bearer demo' },
    { method: 'POST', body: JSON.stringify(replay), key: 'replay-key', auth: 'Bearer demo' },
  ]);
});

it('连接后选用真实已完成工单并显示企业驳回与工作台待同步', async () => {
  const user = userEvent.setup();
  const api = stub({ ...overview, connector: null });
  api.connectEnterprise.mockImplementation(() => {
    api.getEnterprise.mockResolvedValue(overview);
    return Promise.resolve(connector);
  });
  const returned = {
    ...first,
    runId: completed.runId,
    ticketId: completed.ticketId!,
    title: completed.title,
    decision: 'REJECTED',
  } as const;
  api.createEnterpriseReceipt.mockImplementation(() => {
    api.getEnterprise.mockResolvedValue({ ...overview, receipts: [returned] });
    return Promise.resolve(returned);
  });
  mount(api);
  await user.click(await screen.findByRole('button', { name: '连接演示企业' }));
  await user.click(await screen.findByRole('button', { name: '新建投递' }));
  expect(screen.getByText('WO-1001 上海住宿超标复核')).toBeTruthy();
  await user.click(screen.getByRole('radio', { name: '已完成工单' }));
  await screen.findByText('WO-2201 已完成的真实工单');
  expect(screen.queryByText('别的工作区')).toBeNull();
  expect(screen.queryByText('未完成的工单')).toBeNull();
  await user.click(screen.getByRole('radio', { name: '已驳回' }));
  await user.click(screen.getByRole('radio', { name: '首次失败' }));
  await user.click(screen.getByRole('button', { name: '模拟企业回调' }));
  await screen.findByRole('heading', { name: completed.title });
  expect(api.createEnterpriseReceipt).toHaveBeenCalledWith(
    { workspaceId, runId: completed.runId, decision: 'REJECTED', scenario: 'fail_once' },
    expect.any(String),
    expect.any(AbortSignal),
  );
  expect(screen.getByText('待同步')).toBeTruthy();
  expect(screen.getByText('已驳回')).toBeTruthy();
});

it('同名同号的示例工单和任务中心工单在历史、详情与审计中可区分', async () => {
  const user = userEvent.setup();
  const taskReceipt = {
    ...first,
    eventId: 'task-event',
    externalId: 'INC-124',
    runId: completed.runId,
  };
  mount(stub({ ...overview, receipts: [first, taskReceipt] }));

  const history = await screen.findByRole('region', { name: '历史回执' });
  expect(within(history).getByRole('button', { name: /INC-123.*示例工单/ })).toBeTruthy();
  const detail = screen.getByRole('region', { name: first.title });
  expect(within(detail).getByText('示例工单')).toBeTruthy();
  expect(within(detail).getByText(first.ticketId)).toBeTruthy();

  await user.click(within(history).getByRole('button', { name: /INC-124.*任务中心工单/ }));
  expect(within(detail).getByText('任务中心工单')).toBeTruthy();
  expect(within(detail).getByText(first.ticketId)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '审计与追踪' }));
  const audit = screen.getByRole('dialog', { name: '审计与追踪' });
  expect(within(audit).getByText('任务中心工单')).toBeTruthy();
  expect(within(audit).getByText(taskReceipt.runId)).toBeTruthy();
});

it('重新挂载后用未确认提交的同一个键和原表单内容手动恢复', async () => {
  const user = userEvent.setup();
  const api = stub();
  api.createEnterpriseReceipt
    .mockRejectedValueOnce(
      new ApiError(503, {
        code: 'upstream_unavailable',
        message: '企业连接服务暂时不可用',
        retryable: true,
      }),
    )
    .mockImplementationOnce(() => {
      api.getEnterprise.mockResolvedValue({ ...overview, receipts: [first] });
      return Promise.resolve(first);
    });
  const before = mount(api);
  await user.click(await screen.findByRole('button', { name: '新建投递' }));
  await user.click(screen.getByRole('radio', { name: '持续失败' }));
  await user.click(screen.getByRole('button', { name: '模拟企业回调' }));
  await screen.findByText('企业连接服务暂时不可用');
  before.unmount();
  mount(api);
  await user.click(await screen.findByRole('button', { name: '继续提交投递' }));
  expect(screen.getByText('上次提交结果尚未确认，可以继续提交原请求。')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '重试提交' }));
  await screen.findByRole('heading', { name: first.title });
  expect(api.createEnterpriseReceipt.mock.calls).toHaveLength(2);
  expect(api.createEnterpriseReceipt.mock.calls[0]?.slice(0, 2)).toEqual(
    api.createEnterpriseReceipt.mock.calls[1]?.slice(0, 2),
  );
  expect(sessionStorage.getItem(`stage12:enterprise:create:${workspaceId}`)).toBeNull();
});

it('拒绝晚到列表覆盖新回执，轮询后保留手动选中的旧回执', async () => {
  const user = userEvent.setup();
  const api = stub();
  const stale = Promise.withResolvers<Stage12EnterpriseOverview>();
  const older = { ...success, eventId: 'older', externalId: 'INC-122', title: '较早的一条' };
  api.getEnterprise.mockResolvedValueOnce(overview).mockReturnValueOnce(stale.promise);
  api.createEnterpriseReceipt.mockImplementation(() => {
    api.getEnterprise.mockResolvedValue({ ...overview, receipts: [first, older] });
    return Promise.resolve(first);
  });
  mount(api);
  await user.click(await screen.findByRole('button', { name: '新建投递' }));
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
  expect(api.getEnterprise).toHaveBeenCalledTimes(2);
  await user.click(screen.getByRole('button', { name: '模拟企业回调' }));
  await screen.findByText(first.externalId, { selector: '.enterprise-order-id span' });
  await act(async () => {
    stale.resolve(overview);
    await stale.promise;
  });
  expect(
    screen.getByText(first.externalId, { selector: '.enterprise-order-id span' }),
  ).toBeTruthy();

  await user.click(await screen.findByRole('button', { name: /INC-122.*查看回执/ }));
  await screen.findByRole('heading', { name: older.title });
  api.getEnterprise.mockResolvedValue({ ...overview, receipts: [dead, older] });
  await waitFor(() => expect(api.getEnterprise).toHaveBeenCalledTimes(4), { timeout: 2000 });
  expect(screen.getByRole('heading', { name: older.title })).toBeTruthy();
  expect(screen.getByRole('button', { current: true }).textContent).toContain(older.externalId);
});

it('轮询进入死信，确认后重放旧投递并保留所有记录与审计', async () => {
  const user = userEvent.setup();
  const api = stub({ ...overview, receipts: [dead] });
  api.getEnterprise.mockResolvedValueOnce({ ...overview, receipts: [first] });
  api.replayEnterpriseReceipt.mockImplementation(() => {
    api.getEnterprise.mockResolvedValue({ ...overview, receipts: [success] });
    return Promise.resolve(success);
  });
  mount(api);
  await screen.findByText('投递中');
  const pendingNote = screen.getByText('企业回执已生成').parentElement;
  expect(pendingNote?.dataset.tone).toBe('evidence');
  const replay = await screen.findByRole('button', { name: '重放回执' }, { timeout: 2500 });
  await user.click(replay);
  const dialog = screen.getByRole('dialog', { name: '重放这条回执？' });
  expect(api.replayEnterpriseReceipt).not.toHaveBeenCalled();
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  expect(document.activeElement).toBe(replay);
  await user.click(replay);
  await user.click(screen.getByRole('button', { name: '确认重放' }));
  await screen.findByText('重放成功，工作台已同步');
  expect(api.replayEnterpriseReceipt).toHaveBeenCalledWith(
    first.eventId,
    { workspaceId, deliveryId: initialDelivery.deliveryId },
    expect.any(String),
    expect.any(AbortSignal),
  );
  expect(screen.getAllByText('接收失败')).toHaveLength(3);
  expect(screen.getByText('第 2 轮 · 重放第 1 次')).toBeTruthy();
  const audit = screen.getByRole('button', { name: '审计与追踪' });
  await user.click(audit);
  const details = within(screen.getByRole('dialog', { name: '审计与追踪' }));
  expect(document.activeElement).toBe(details.getByRole('heading', { name: '审计与追踪' }));
  await user.tab();
  expect(document.activeElement).toBe(details.getByRole('region', { name: '回执标识与审计记录' }));
  await user.tab();
  expect(document.activeElement).toBe(details.getByRole('button', { name: '关闭' }));
  expect(details.getByText('first-delivery')).toBeTruthy();
  expect(details.getByText('replay-delivery')).toBeTruthy();
  expect(details.getByText(/audit-request/)).toBeTruthy();
  expect(details.getByText(first.traceId)).toBeTruthy();
  await user.click(details.getByRole('button', { name: '关闭' }));
  expect(document.activeElement).toBe(audit);
});

it('只读用户可以读取回执和审计，读取失败可以恢复', async () => {
  const user = userEvent.setup();
  const api = stub({ ...overview, receipts: [dead], canWrite: false, canReplay: false });
  api.getEnterprise.mockRejectedValueOnce(new Error('read failed'));
  mount(api);
  await user.click(await screen.findByRole('button', { name: '重新加载' }));
  await screen.findByText('当前账号仅可查看回执与审计。');
  expect(screen.queryByRole('button', { name: '新建投递' })).toBeNull();
  expect(screen.queryByRole('button', { name: '重放回执' })).toBeNull();
  await user.click(screen.getByRole('button', { name: '审计与追踪' }));
  expect(screen.getByRole('dialog', { name: '审计与追踪' })).toBeTruthy();
});

it('重放响应丢失后仍用原来的死信编号和幂等键确认结果', async () => {
  const user = userEvent.setup();
  const api = stub({ ...overview, receipts: [dead] });
  api.replayEnterpriseReceipt
    .mockImplementationOnce(() => {
      api.getEnterprise.mockResolvedValue({ ...overview, receipts: [success] });
      return Promise.reject(
        new ApiError(0, { code: 'upstream_unavailable', message: '网络请求失败', retryable: true }),
      );
    })
    .mockResolvedValueOnce(success);
  mount(api);
  await user.click(await screen.findByRole('button', { name: '重放回执' }));
  await user.click(screen.getByRole('button', { name: '确认重放' }));
  await screen.findByText('重放成功，工作台已同步');
  await user.click(screen.getByRole('button', { name: '重试重放' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.replayEnterpriseReceipt.mock.calls).toHaveLength(2);
  expect(api.replayEnterpriseReceipt.mock.calls[0]?.slice(0, 3)).toEqual(
    api.replayEnterpriseReceipt.mock.calls[1]?.slice(0, 3),
  );
});

it('首次失败后显示等待重试，收到成功回执后保留两次尝试', async () => {
  const retrying: Stage12EnterpriseReceipt = {
    ...first,
    scenario: 'fail_once',
    decision: 'REJECTED',
    deliveries: [
      { ...initialDelivery, status: 'retry_wait', attempts: failedAttempts.slice(0, 1) },
    ],
  };
  const delivered: Stage12EnterpriseReceipt = {
    ...retrying,
    localStatus: 'rejected',
    deliveries: [
      {
        ...initialDelivery,
        status: 'delivered',
        attempts: [
          ...failedAttempts.slice(0, 1),
          { attempt: 2, occurredAt: createdAt, httpStatus: 200, message: '接收成功' },
        ],
      },
    ],
  };
  const api = stub({ ...overview, receipts: [delivered] });
  api.getEnterprise.mockResolvedValueOnce({ ...overview, receipts: [retrying] });
  mount(api);
  await screen.findByText('等待重试');
  await screen.findByText('自动重试后已同步', {}, { timeout: 2500 });
  expect(screen.getAllByText('已驳回')).toHaveLength(2);
  expect(screen.getByText('接收失败')).toBeTruthy();
  expect(screen.getByText('接收成功')).toBeTruthy();
});
