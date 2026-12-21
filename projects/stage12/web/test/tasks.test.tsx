// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { Stage12Task, Stage12TaskEvent } from '@mll/contracts';
import { ApiError, createApi } from '../src/api';
import type { TaskApi } from '../src/api';
import { TaskCenter } from '../src/TaskCenter';
import { mergeTaskEvents, taskEventCursor } from '../src/useTaskData';

const workspaceId = 'workspace';
const timestamp = '2026-01-01T09:41:02.000Z';
const jobId = 'job_1234567890abcdef1234567890abcdef';
const executionId = 'exec_1234567890abcdef1234567890abcdef';
const traceId = '1234567890abcdef1234567890abcdef';

const waiting: Stage12Task = {
  runId: 'run-1',
  workspaceId,
  title: '上海住宿超标复核',
  description: '每晚 680 元，超过上限 30 元，请补充说明。',
  traceId,
  requestId: 'request-1',
  createdAt: timestamp,
  updatedAt: timestamp,
  scenario: 'normal',
  status: 'waiting_approval',
  jobId: null,
  ticketId: null,
  message: '工单计划等待人工审批',
  executions: [],
};

const oldExecution: Stage12Task['executions'][number] = {
  executionId,
  status: 'dead_letter',
  createdAt: timestamp,
  attempts: [
    {
      attempt: 1,
      status: 'failed',
      startedAt: timestamp,
      finishedAt: timestamp,
      message: '模拟下游暂不可用',
    },
  ],
};

const succeeded: Stage12Task = {
  ...waiting,
  status: 'succeeded',
  jobId,
  ticketId: 'WO-1001',
  executions: [
    {
      ...oldExecution,
      status: 'succeeded',
      attempts: [{ ...oldExecution.attempts[0]!, status: 'succeeded', message: '工单已创建' }],
    },
  ],
};

function taskEvent(seq: number, patch: Partial<Stage12TaskEvent> = {}): Stage12TaskEvent {
  return {
    seq,
    occurredAt: timestamp,
    status: 'planning',
    message: 'Agent 正在生成工单计划',
    runId: waiting.runId,
    jobId: null,
    executionId: null,
    attempt: null,
    traceId,
    ...patch,
  };
}

function taskStub(initial: Stage12Task[] = [], canWrite = true) {
  const tasks = new Map(initial.map((task) => [task.runId, task]));
  const update = (task: Stage12Task) => {
    tasks.set(task.runId, task);
    return task;
  };
  const create = vi
    .fn<TaskApi['createTask']>()
    .mockImplementation(() => Promise.resolve(update(waiting)));
  const listEvents = vi.fn<TaskApi['listTaskEvents']>().mockResolvedValue([]);
  const approve = vi.fn<TaskApi['decideTask']>().mockImplementation(() =>
    Promise.resolve(
      update({
        ...waiting,
        status: 'planning',
        message: '工单计划已批准，等待授权确认',
      }),
    ),
  );
  const retry = vi.fn<TaskApi['retryTask']>();
  const cancel = vi.fn<TaskApi['cancelTask']>();
  const api: TaskApi = {
    createTask: create,
    listTasks: () =>
      Promise.resolve({ tasks: [...tasks.values()], canWrite, canApprove: canWrite }),
    getTask: (id) => {
      const task = tasks.get(id);
      return task ? Promise.resolve(task) : Promise.reject(new Error('fixture missing task'));
    },
    listTaskEvents: listEvents,
    decideTask: approve,
    retryTask: retry,
    cancelTask: cancel,
  };
  return { api, update, create, listEvents, approve, retry, cancel };
}

function showTasks(api: TaskApi) {
  return render(<TaskCenter active api={api} workspaceId={workspaceId} changeToken={vi.fn()} />);
}

const unavailable = new ApiError(0, {
  code: 'upstream_unavailable',
  message: '连接工作台失败，请重试',
  retryable: true,
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

it('创建响应中断时保留原始计划和请求键，批准后单独等待 Go 派发', async () => {
  const user = userEvent.setup();
  const { api, create, approve } = taskStub();
  create.mockRejectedValueOnce(unavailable);
  showTasks(api);

  const start = await screen.findByRole('button', { name: '新建工单计划' });
  expect(screen.getAllByRole('button', { name: '新建工单计划' })).toHaveLength(1);
  await user.click(start);
  await user.click(screen.getByRole('radio', { name: '首次超时' }));
  await user.click(screen.getByRole('button', { name: '生成工单计划' }));
  expect((await screen.findByRole('alert')).textContent).toContain('暂时无法提交计划');
  expect(screen.getByLabelText<HTMLInputElement>('工单标题').disabled).toBe(true);
  await user.click(screen.getByRole('button', { name: '重试提交' }));
  expect(create.mock.calls[1]?.slice(0, 2)).toEqual(create.mock.calls[0]?.slice(0, 2));
  expect(create.mock.calls[0]?.[0]).toMatchObject({ workspaceId, scenario: 'timeout_once' });
  expect(screen.queryByText('工单已创建')).toBeNull();

  await user.click(await screen.findByRole('button', { name: '批准并派发' }));
  expect(approve.mock.calls[0]?.slice(0, 2)).toEqual([waiting.runId, 'approve']);
  expect(await screen.findByText('已批准，等待派发')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '批准并派发' })).toBeNull();
  expect(screen.queryByText('工单已创建')).toBeNull();
});

it('创建请求已到达、结果未返回时重新进入，重填原内容续提交，确认后允许同参新建', async () => {
  const user = userEvent.setup();
  const { api, create, update } = taskStub();
  const saved = { ...waiting, title: '内部工单标题', description: '内部工单说明' };
  const response = Promise.withResolvers<Stage12Task>();
  create
    .mockImplementationOnce(() => {
      update(saved);
      return response.promise;
    })
    .mockRejectedValueOnce(
      new ApiError(409, {
        code: 'idempotency_conflict',
        message: '幂等键已用于另一项工单计划',
        retryable: false,
      }),
    )
    .mockResolvedValueOnce(saved);
  const before = showTasks(api);
  await user.click(await screen.findByRole('button', { name: '新建工单计划' }));
  const fillPlan = () => {
    fireEvent.change(screen.getByLabelText('工单标题'), { target: { value: saved.title } });
    fireEvent.change(screen.getByLabelText('工单说明'), { target: { value: saved.description } });
  };
  fillPlan();
  await user.click(screen.getByRole('button', { name: '生成工单计划' }));
  const original = create.mock.calls[0];
  expect(sessionStorage.getItem(`stage12:task:create:${workspaceId}`)).toBe(original?.[1]);
  before.unmount();
  response.resolve(saved);

  const other = render(<TaskCenter active api={api} workspaceId="another" changeToken={vi.fn()} />);
  expect(await screen.findByRole('button', { name: '新建工单计划' })).toBeTruthy();
  other.unmount();

  const restored = showTasks(api);
  await user.click(await screen.findByRole('button', { name: '继续提交工单计划' }));
  expect(screen.getByLabelText<HTMLInputElement>('工单标题').value).toBe('');
  expect(screen.getByLabelText<HTMLTextAreaElement>('工单说明').value).toBe('');
  fillPlan();
  await user.click(screen.getByRole('radio', { name: '首次超时' }));
  await user.click(screen.getByRole('button', { name: '继续提交原计划' }));
  expect(
    await screen.findByText('填写内容与原计划不一致，请核对标题、说明和演示模式。'),
  ).toBeTruthy();
  expect(create.mock.calls[1]?.[1]).toBe(original?.[1]);
  await user.click(screen.getByRole('radio', { name: '正常' }));
  await user.click(screen.getByRole('button', { name: '继续提交原计划' }));
  expect(await screen.findByRole('heading', { name: saved.title })).toBeTruthy();
  expect(create.mock.calls[2]?.slice(0, 2)).toEqual(original?.slice(0, 2));
  expect(sessionStorage.getItem(`stage12:task:create:${workspaceId}`)).toBeNull();
  restored.unmount();

  showTasks(api);
  await user.click(await screen.findByRole('button', { name: '新建工单计划' }));
  fillPlan();
  await user.click(screen.getByRole('button', { name: '生成工单计划' }));
  expect(create.mock.calls[3]?.[0]).toEqual(original?.[0]);
  expect(create.mock.calls[3]?.[1]).not.toBe(original?.[1]);
});

it('死信补救复用失败执行号和请求键，并保留旧执行记录', async () => {
  const user = userEvent.setup();
  const dead = { ...waiting, jobId, status: 'dead_letter' as const, executions: [oldExecution] };
  const { api, retry, update } = taskStub([dead]);
  retry.mockRejectedValueOnce(unavailable).mockImplementation(() =>
    Promise.resolve(
      update({
        ...dead,
        status: 'running',
        executions: [
          oldExecution,
          { ...oldExecution, executionId: 'new-execution', status: 'running', attempts: [] },
        ],
      }),
    ),
  );
  showTasks(api);

  await user.click(await screen.findByRole('button', { name: /上海住宿超标复核/ }));
  await user.click(await screen.findByRole('button', { name: '重新执行' }));
  await user.click(await screen.findByRole('button', { name: '重试操作' }));
  expect(retry.mock.calls[0]?.slice(0, 2)).toEqual([waiting.runId, executionId]);
  expect(retry.mock.calls[1]?.slice(0, 3)).toEqual(retry.mock.calls[0]?.slice(0, 3));
  expect(await screen.findByText('正在重新执行')).toBeTruthy();
  await user.click(screen.getByText('查看原执行 1'));
  expect(screen.getByText('第 1 次尝试失败')).toBeTruthy();
});

it('只读凭据可以回放和追踪；连接恢复后从已收到的序号继续', async () => {
  const user = userEvent.setup();
  const { api, listEvents } = taskStub([succeeded], false);
  const first = taskEvent(1, { message: '工单计划已批准，等待授权确认' });
  const second = taskEvent(2, { status: 'succeeded', message: '工单 WO-1001 已创建' });
  listEvents.mockResolvedValueOnce([first]).mockResolvedValue([first, second]);
  showTasks(api);

  expect(
    (await screen.findByRole<HTMLButtonElement>('button', { name: '新建工单计划' })).disabled,
  ).toBe(true);
  await user.click(screen.getByRole('button', { name: /上海住宿超标复核/ }));
  expect(await screen.findByText('WO-1001')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '取消任务' })).toBeNull();
  await user.click(screen.getByRole('button', { name: '历史回放' }));
  const replay = screen.getByRole('region', { name: '历史回放' });
  expect(within(replay).getByText('人工')).toBeTruthy();

  fireEvent(window, new Event('online'));
  await waitFor(() => expect(listEvents.mock.calls[1]?.slice(0, 2)).toEqual([waiting.runId, 1]));
  expect(await within(replay).findByText(second.message)).toBeTruthy();
  expect(within(replay).getAllByText(first.message)).toHaveLength(1);

  await user.click(screen.getByRole('button', { name: '返回任务详情' }));
  await user.click(screen.getByRole('button', { name: '查看追踪' }));
  expect(screen.getByText(traceId)).toBeTruthy();
  expect(screen.getByText(executionId)).toBeTruthy();
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await user.click(screen.getByRole('button', { name: '复制追踪 ID' }));
  expect(writeText).toHaveBeenCalledWith(traceId);
  expect(await screen.findByText('已复制追踪 ID')).toBeTruthy();
  writeText.mockRestore();
});

it('合并重复和乱序事件时，从连续历史末尾续读', () => {
  const first = taskEvent(1);
  const third = taskEvent(3);
  const missingSecond = mergeTaskEvents(
    [first],
    [third, first, taskEvent(2, { runId: 'other' })],
    waiting.runId,
  );
  expect(taskEventCursor(missingSecond)).toBe(1);
  expect(
    mergeTaskEvents(missingSecond, [taskEvent(2)], waiting.runId).map((event) => event.seq),
  ).toEqual([1, 2, 3]);
});

it('按任务契约请求审批、取消、重试和增量历史', async () => {
  const fetcher = vi.fn<typeof fetch>(() =>
    Promise.resolve(Response.json({ task: waiting, events: [] })),
  );
  const api = createApi('token', fetcher);
  await api.decideTask('run-1', 'approve');
  await api.cancelTask('run-1');
  await api.retryTask('run-1', executionId, 'original-key');
  await api.listTaskEvents('run-1', 9);

  const calls = fetcher.mock.calls;
  expect(calls.map(([path]) => path)).toEqual([
    '/v1/tasks/run-1/decision',
    '/v1/tasks/run-1/cancel',
    '/v1/tasks/run-1/retry',
    '/v1/tasks/run-1/events?after=9',
  ]);
  expect(calls[0]?.[1]?.body).toBe('{"decision":"approve"}');
  expect(calls[1]?.[1]?.body).toBe('{}');
  expect(calls[2]?.[1]?.body).toBe(JSON.stringify({ executionId }));
  expect(new Headers(calls[2]?.[1]?.headers).get('Idempotency-Key')).toBe('original-key');
});

it('详情先完成时立即更新选中行，迟到的列表响应和返回列表都保留完成状态', async () => {
  const user = userEvent.setup();
  const running: Stage12Task = { ...succeeded, ticketId: null, status: 'running' };
  const finished: Stage12Task = { ...succeeded, updatedAt: '2026-01-01T09:41:02.0004521Z' };
  const { api } = taskStub([running]);
  const stale = { tasks: [running], canWrite: true, canApprove: true };
  const lateList = Promise.withResolvers<Awaited<ReturnType<TaskApi['listTasks']>>>();
  const list = vi
    .fn<TaskApi['listTasks']>()
    .mockResolvedValueOnce(stale)
    .mockReturnValueOnce(lateList.promise)
    .mockResolvedValue(stale);
  const detail = vi
    .fn<TaskApi['getTask']>()
    .mockResolvedValueOnce(running)
    .mockResolvedValue(finished);
  showTasks({ ...api, listTasks: list, getTask: detail });

  await user.click(await screen.findByRole('button', { name: /上海住宿超标复核.*执行中/ }));
  await screen.findByRole('heading', { name: running.title });
  fireEvent(window, new Event('online'));
  expect(await screen.findByText('WO-1001')).toBeTruthy();
  expect(screen.getByRole('button', { name: /上海住宿超标复核.*已完成/ })).toBeTruthy();

  lateList.resolve({ ...stale, canWrite: false });
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '新建工单计划' }).disabled).toBe(
      true,
    ),
  );
  fireEvent.click(screen.getByText('返回任务列表'));
  expect(await screen.findByRole('button', { name: /上海住宿超标复核.*已完成/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /上海住宿超标复核.*执行中/ })).toBeNull();
});

it('取消正在处理时锁定当前任务，完成后仍可切换到另一任务', async () => {
  const user = userEvent.setup();
  const other = { ...waiting, runId: 'run-2', title: '北京住宿复核' };
  const { api, cancel, update } = taskStub([waiting, other]);
  const response = Promise.withResolvers<Stage12Task>();
  cancel.mockImplementation(() => response.promise.then(update));
  showTasks(api);

  await user.click(await screen.findByRole('button', { name: /上海住宿超标复核/ }));
  await user.click(await screen.findByRole('button', { name: '取消任务' }));
  await user.click(screen.getByRole('button', { name: '确认取消' }));
  const otherButton = screen.getByRole<HTMLButtonElement>('button', { name: /北京住宿复核/ });
  expect(otherButton.disabled).toBe(true);
  expect(cancel.mock.calls[0]?.[0]).toBe(waiting.runId);
  response.resolve({ ...waiting, status: 'cancelled', message: '工单计划已取消' });

  expect(await screen.findByText('工单计划已取消')).toBeTruthy();
  expect(screen.getByText('未派发，没有执行记录。')).toBeTruthy();
  await user.click(otherButton);
  expect(await screen.findByRole('heading', { name: other.title })).toBeTruthy();
  expect(screen.getByRole('button', { name: '批准并派发' })).toBeTruthy();
});
