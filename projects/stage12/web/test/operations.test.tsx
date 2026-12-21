// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Stage12EnterpriseOverview, Stage12TaskListResponse } from '@mll/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { OperationsPanel } from '../src/OperationsPanel';
import { ApiError } from '../src/api';
import { summarizeRequests } from '../src/operationsChecks';
import type { OperationsApi } from '../src/operationsChecks';
import { checkRecovery, drills, startDrill } from '../src/operationsDrills';

const now = '2026-01-01T11:00:00.000Z';
const older = '2026-01-01T09:00:00.000Z';
const taskList: Stage12TaskListResponse = {
  canWrite: true,
  canApprove: true,
  tasks: [
    {
      runId: 'run-1',
      workspaceId: 'travel',
      title: '差旅执行任务',
      scenario: 'always_fail',
      status: 'dead_letter',
      createdAt: older,
      updatedAt: now,
      jobId: 'job-1',
      ticketId: null,
    },
  ],
};
const overview: Stage12EnterpriseOverview = {
  connector: null,
  canWrite: true,
  canReplay: true,
  receipts: [
    {
      workspaceId: 'travel',
      eventId: 'event-1',
      runId: 'run-1',
      ticketId: 'WO-1001',
      title: '上海住宿超标复核',
      externalId: 'INC-123',
      customerId: 'CRM-042',
      decision: 'APPROVED',
      scenario: 'always_fail',
      traceId: 'actual-trace',
      createdAt: older,
      localStatus: 'approved',
      deliveries: [
        {
          deliveryId: 'delivery-1',
          round: 1,
          requestId: 'delivery-request-1',
          status: 'dead_letter',
          createdAt: older,
          attempts: [1, 2, 3].map((attempt) => ({
            attempt,
            occurredAt: older,
            httpStatus: 503,
            message: 'raw-upstream-detail',
          })),
        },
        {
          deliveryId: 'delivery-2',
          round: 2,
          requestId: 'delivery-request-2',
          status: 'delivered',
          createdAt: now,
          attempts: [{ attempt: 1, occurredAt: now, httpStatus: 200, message: 'ok' }],
        },
      ],
      audit: [{ occurredAt: now, requestId: 'actual-request', message: 'raw-audit-detail' }],
    },
  ],
};

function apiStub() {
  return {
    listDocuments: vi.fn<OperationsApi['listDocuments']>().mockResolvedValue({
      documents: [
        {
          sourceId: 'source-1',
          title: '差旅管理办法',
          activeVersion: 1,
          versions: [
            { version: 1, createdAt: older, chunkCount: 2 },
            { version: 2, createdAt: now, chunkCount: 4 },
          ],
        },
      ],
      canWrite: true,
    }),
    listTasks: vi.fn<OperationsApi['listTasks']>().mockResolvedValue(taskList),
    getEnterprise: vi.fn<OperationsApi['getEnterprise']>().mockResolvedValue(overview),
  };
}

afterEach(cleanup);

it('以当前工作区读取三条链路，并展示真实存在的证据和采样口径', async () => {
  const user = userEvent.setup();
  const api = apiStub();
  render(<OperationsPanel api={api} workspaceId="travel" />);
  await screen.findByText('3 / 3 次正确应答（100%）');
  for (const read of Object.values(api)) {
    expect(read).toHaveBeenCalledExactlyOnceWith('travel', expect.any(AbortSignal));
  }
  expect(screen.getByText('差旅管理办法')).toBeTruthy();
  expect(screen.getByText('v1 · 2 个片段')).toBeTruthy();
  expect(screen.getByText('v2')).toBeTruthy();
  expect(screen.getByText(/暂无 · 此入口读取资料/)).toBeTruthy();
  expect(screen.getByText(/30 天可用性 ≥ 99.9%.*未评估/)).toBeTruthy();
  await user.click(screen.getByRole('radio', { name: '差旅工单排队与执行' }));
  expect(screen.getByText('差旅执行任务')).toBeTruthy();
  expect(screen.getByText('job-1')).toBeTruthy();
  expect(screen.getByText('1 条失败或死信 · 0 条待重试')).toBeTruthy();
  expect(screen.getByText(/列表未返回追踪/)).toBeTruthy();
  await user.click(screen.getByRole('radio', { name: '企业审批回执同步到桌面' }));
  expect(screen.getByText('上海住宿超标复核')).toBeTruthy();
  expect(screen.getByText('第 2 轮 · 已投递 · 累计失败 3 次')).toBeTruthy();
  expect(screen.getByText('actual-trace')).toBeTruthy();
  expect(screen.getByText('actual-request')).toBeTruthy();
  expect(screen.getByText(/暂无 · 此入口仅核对工作台回执/)).toBeTruthy();
  expect(screen.queryByText(/raw-.*detail/)).toBeNull();
});

it('保留入口失败的分母、排除权限拒绝，并用重试重新读取空记录', async () => {
  const user = userEvent.setup();
  const api = apiStub();
  api.listDocuments
    .mockRejectedValueOnce(
      new ApiError(503, {
        code: 'upstream_unavailable',
        message: 'internal-message',
        retryable: true,
      }),
    )
    .mockResolvedValue({ canWrite: false, documents: [] });
  api.listTasks.mockRejectedValue(
    new ApiError(403, {
      code: 'forbidden',
      message: 'private-scope',
      retryable: false,
    }),
  );
  api.getEnterprise.mockResolvedValue({ ...overview, canWrite: false });
  render(<OperationsPanel api={api} workspaceId="travel" />);
  await screen.findByText(/1 \/ 2 次正确应答.*权限拒绝排除 1 次/);
  expect(screen.getByRole('alert').textContent).toContain('无法加载');
  await user.click(screen.getByRole('radio', { name: '差旅工单排队与执行' }));
  expect(screen.getByRole('alert').textContent).toContain('无法读取');
  expect(screen.queryByText(/internal-message|private-scope/)).toBeNull();
  expect(screen.getByText('运行检查为只读。模拟演练需要操作权限。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '开始演练' })).toBeNull();
  await user.click(screen.getByRole('button', { name: '重试检查' }));
  await screen.findByText(/2 \/ 2 次正确应答.*权限拒绝排除 1 次/);
  await user.click(screen.getByRole('radio', { name: '住宿政策更新与历史证据' }));
  expect(screen.getByText(/暂无知识库资料/)).toBeTruthy();
});

it('切换工作区时立即清除旧记录，忽略随后返回的旧结果', async () => {
  const api = apiStub();
  let resolve: ((value: Stage12EnterpriseOverview) => void) | undefined;
  api.getEnterprise
    .mockImplementationOnce(
      () =>
        new Promise((complete) => {
          resolve = complete;
        }),
    )
    .mockResolvedValue({ ...overview, receipts: [] });
  api.listTasks.mockResolvedValueOnce(taskList).mockResolvedValue({ ...taskList, tasks: [] });
  api.listDocuments
    .mockResolvedValueOnce({
      canWrite: true,
      documents: [
        { sourceId: 'old-source', title: '上一个工作区资料', activeVersion: 1, versions: [] },
      ],
    })
    .mockResolvedValue({ canWrite: true, documents: [] });
  const view = render(<OperationsPanel api={api} workspaceId="travel" />);
  await screen.findByText('上一个工作区资料');
  view.rerender(<OperationsPanel api={api} workspaceId="other" />);
  expect(screen.queryByText('上一个工作区资料')).toBeNull();
  expect(api.getEnterprise.mock.calls[0]?.[1]?.aborted).toBe(true);
  act(() => resolve?.(overview));
  const user = userEvent.setup();
  await user.click(screen.getByRole('radio', { name: '企业审批回执同步到桌面' }));
  await screen.findByText(/暂无企业审批回执/);
  expect(screen.queryByText('actual-trace')).toBeNull();
});

it('用最近秩求成功样本 P95，将失败和拒绝区别计数', () => {
  const sample = summarizeRequests([
    ...Array.from({ length: 20 }, (_, index) => ({
      kind: 'correct' as const,
      durationMs: 150 + index,
    })),
    { kind: 'failed' },
    { kind: 'excluded' },
  ]);
  expect(sample).toEqual({
    correct: 20,
    excluded: 1,
    eligible: 21,
    availability: 20 / 21,
    p95: 168,
  });
  expect(summarizeRequests([{ kind: 'excluded' }])).toMatchObject({
    availability: undefined,
    p95: undefined,
  });
});

it.each(drills.map((drill) => ({ drill, name: drill.name })))(
  '$name 检测故障、核对恢复结果并计算演练样本',
  ({ drill }) => {
    const run = startDrill(drill);
    expect(run.fault.detected).toBe(true);
    const { verification, report } = checkRecovery(run);
    expect(verification.passed).toBe(true);
    expect(verification.evidence).not.toBe(run.fault.evidence);
    expect(report.metrics).toMatchObject({ correct: 19, eligible: 20, availability: 0.95 });
    expect(report.peak).toBeGreaterThan(1);
    expect(report.unitCost).toBeCloseTo(report.total / 19);
  },
);

it.each([
  {
    config: { readable: [], writeSchema: 1 },
    evidence: '切回 v1 后，仍无法读回原会话。',
  },
  {
    config: { readable: [1], writeSchema: null },
    evidence: '切回 v1 后，已读回原会话，但无法创建新会话。',
  },
  {
    config: { readable: [1], writeSchema: 2 },
    evidence: '切回 v1 后，已读回原会话并创建新会话，但无法读回新会话。',
  },
])('回滚恢复失败时记录检查结果，$evidence', ({ config, evidence }) => {
  const drill = drills.find(({ name }) => name === '回滚');
  if (!drill) throw new Error('缺少回滚演练。');
  const { verification, report } = checkRecovery({ drill, fault: drill.run(config) });
  expect(verification).toEqual({ passed: false, evidence });
  expect(report.metrics.correct).toBe(18);
  expect(report.completions).toBe(18);
});

it('从回滚走到复盘，复盘返回恢复焦点且保留本次本地报告', async () => {
  const user = userEvent.setup();
  const api = apiStub();
  render(<OperationsPanel api={api} workspaceId="travel" />);
  const exercise = await screen.findByRole('button', { name: '开始演练' });
  await user.click(screen.getByRole('radio', { name: '回滚' }));
  await user.click(exercise);
  const confirm = screen.getByRole('heading', { name: '运行一次模拟故障' });
  expect(document.activeElement).toBe(confirm);
  await user.click(screen.getByRole('button', { name: '确认开始' }));
  await screen.findByText(/新配置 v2.*冒烟失败/);
  await user.click(screen.getByRole('button', { name: '检查恢复' }));
  const recoveryEvidence = '切回 v1 后，已读回原会话，并成功创建和读回新会话。';
  await screen.findByText(recoveryEvidence);
  await user.click(screen.getByRole('button', { name: '查看复盘' }));
  const report = screen.getByRole('region', { name: '演练复盘' });
  expect(within(report).getByText(recoveryEvidence)).toBeTruthy();
  expect(within(report).getByText(/样本 20 个请求/)).toBeTruthy();
  expect(within(report).getByText(/完成 19 条/)).toBeTruthy();
  await user.click(within(report).getByRole('button', { name: '返回运行检查' }));
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '开始演练' })),
  );
  await user.click(screen.getByRole('button', { name: '查看上次复盘' }));
  expect(screen.getByRole('heading', { name: '演练复盘' })).toBeTruthy();
  expect(api.listDocuments).toHaveBeenCalledTimes(1);
  expect(api.listTasks).toHaveBeenCalledTimes(1);
  expect(api.getEnterprise).toHaveBeenCalledTimes(1);
});

it('异常应答和越工作区记录算入口失败，并隐藏未授权数据', async () => {
  const api = apiStub();
  api.getEnterprise.mockResolvedValue({
    ...overview,
    receipts: overview.receipts.map((record) => ({ ...record, workspaceId: 'other' })),
  });
  api.listDocuments.mockResolvedValue({ canWrite: true } as Awaited<
    ReturnType<OperationsApi['listDocuments']>
  >);
  const user = userEvent.setup();
  render(<OperationsPanel api={api} workspaceId="travel" />);
  await screen.findByText(/1 \/ 3 次正确应答/);
  expect(screen.getByRole('alert').textContent).toContain('无法加载');
  await user.click(screen.getByRole('radio', { name: '企业审批回执同步到桌面' }));
  expect(screen.getByRole('alert').textContent).toContain('无法加载');
  expect(screen.queryByText('actual-trace')).toBeNull();
});
