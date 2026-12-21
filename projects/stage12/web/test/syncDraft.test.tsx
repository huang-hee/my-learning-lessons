// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Stage12DesktopNote, Stage12EnterpriseReceipt } from '@mll/contracts';
import { ApiError } from '../src/api';
import type { SyncApi } from '../src/api';
import { invokeDesktop } from '../src/desktopBridge';
import { SyncDraft } from '../src/SyncDraft';
import { DraftChangedError, draftKey, updateDraft } from '../src/syncDraftStorage';
import type { LocalDraft } from '../src/syncDraftStorage';

vi.mock('../src/desktopBridge', () => ({ invokeDesktop: vi.fn() }));

const scope = { workspaceId: 'workspace', eventId: 'receipt-a' };
const createdAt = '2026-12-18T09:41:02.000Z';
const receipt: Stage12EnterpriseReceipt = {
  ...scope,
  runId: null,
  ticketId: 'WO-1001',
  title: '上海住宿超标复核',
  externalId: 'INC-123',
  customerId: 'CRM-042',
  decision: 'APPROVED',
  scenario: 'always_fail',
  traceId: 'trace-1',
  createdAt,
  localStatus: 'approved',
  deliveries: [],
  audit: [],
};
const second = { ...receipt, eventId: 'receipt-b', title: '深圳住宿核对', externalId: 'INC-124' };
const initial: Stage12DesktopNote = {
  ...scope,
  canWrite: true,
  version: 0,
  text: '',
  audit: [],
};
const cloud: Stage12DesktopNote = {
  ...initial,
  version: 1,
  text: '云端备注内容',
  audit: [
    { version: 1, deviceId: 'other-device', occurredAt: createdAt, requestId: 'first-write' },
  ],
};

function stub() {
  return {
    getEnterprise: vi.fn<SyncApi['getEnterprise']>().mockResolvedValue({
      canWrite: true,
      canReplay: true,
      connector: null,
      receipts: [
        receipt,
        second,
        { ...receipt, workspaceId: 'other', eventId: 'other-workspace', title: '另一个工作区' },
        { ...receipt, localStatus: 'pending', eventId: 'pending', title: '仍待同步' },
      ],
    }),
    getDesktopNote: vi
      .fn<SyncApi['getDesktopNote']>()
      .mockImplementation((workspaceId, eventId) =>
        Promise.resolve({ ...initial, workspaceId, eventId }),
      ),
    saveDesktopNote: vi.fn<SyncApi['saveDesktopNote']>(),
  };
}

function mount(api: SyncApi, native = false) {
  return render(<SyncDraft api={api} workspaceId={scope.workspaceId} native={native} />);
}

async function selectAndPull(user: ReturnType<typeof userEvent.setup>, title = receipt.title) {
  await user.click(await screen.findByRole('button', { name: new RegExp(title) }));
  await user.click(screen.getByRole('button', { name: '在线拉取' }));
}

async function queue(user: ReturnType<typeof userEvent.setup>, text = '本机草稿内容') {
  fireEvent.change(await screen.findByRole('textbox', { name: '核对备注内容' }), {
    target: { value: text },
  });
  await user.click(screen.getByRole('button', { name: '保存到本机' }));
  await screen.findByText('草稿已保存到本机。');
}

function error(status: number, code: 'upstream_unavailable' | 'invalid_request') {
  return new ApiError(status, { code, message: '请求失败', retryable: status >= 500 });
}

beforeEach(() => {
  let tail = Promise.resolve();
  const request = <T,>(_name: string, work: () => T | Promise<T>) => {
    const result = tail.then(work);
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, 'locks');
  vi.restoreAllMocks();
  vi.mocked(invokeDesktop).mockReset();
});

it('核对备注时用来源区分同名同号的示例与任务中心回执', async () => {
  const user = userEvent.setup();
  const api = stub();
  api.getEnterprise.mockResolvedValue({
    connector: null,
    canWrite: true,
    canReplay: true,
    receipts: [
      receipt,
      { ...receipt, eventId: second.eventId, externalId: second.externalId, runId: 'run-1' },
    ],
  });
  mount(api);
  expect(await screen.findByRole('button', { name: /INC-123.*WO-1001.*示例工单/ })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: /INC-124.*WO-1001.*任务中心工单/ }));
  expect(screen.getByText('INC-124 / WO-1001 · 任务中心工单')).toBeTruthy();
});

it('只列当前工作区已同步的审批回执，离线保存的备注在刷新及切换回执后仍保留', async () => {
  const user = userEvent.setup();
  const api = stub();
  const first = mount(api);
  await screen.findByRole('button', { name: /上海住宿超标复核/ });
  expect(screen.queryByText('另一个工作区')).toBeNull();
  expect(screen.queryByText('仍待同步')).toBeNull();
  await selectAndPull(user);
  await user.click(await screen.findByRole('button', { name: '模拟断网' }));
  await queue(user, '  保存这段文字  ');
  expect(api.saveDesktopNote).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '恢复联网' })).toBeTruthy();
  first.unmount();

  mount(api);
  await selectAndPull(user, second.title);
  expect((await screen.findByRole<HTMLTextAreaElement>('textbox')).value).toBe('');
  await user.click(screen.getByRole('button', { name: '更换回执' }));
  await selectAndPull(user);
  expect(await screen.findByText('本机待同步')).toBeTruthy();
  expect((await updateDraft(scope, { kind: 'read' }, false)).pending?.text).toBe(
    '  保存这段文字  ',
  );
});

it('原生窗口恢复联网时保留未保存输入，返回列表后再刷新回执', async () => {
  const user = userEvent.setup();
  const api = stub();
  vi.mocked(invokeDesktop).mockResolvedValue({
    ...scope,
    text: '',
    version: 0,
    pending: null,
    conflict: null,
    deviceId: 'native-device',
  });
  mount(api, true);
  await selectAndPull(user);
  await user.click(await screen.findByRole('button', { name: '模拟断网' }));
  const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '核对备注内容' });
  fireEvent.change(input, { target: { value: '尚未保存的输入' } });
  api.getEnterprise.mockRejectedValueOnce(error(503, 'upstream_unavailable'));

  await user.click(screen.getByRole('button', { name: '恢复联网' }));
  expect(screen.getByRole('textbox', { name: '核对备注内容' })).toBe(input);
  expect(input.value).toBe('尚未保存的输入');
  expect(api.getEnterprise).toHaveBeenCalledTimes(1);

  await user.click(screen.getByRole('button', { name: '更换回执' }));
  await user.click(screen.getByRole('button', { name: '丢弃输入并更换' }));
  await screen.findByText('无法加载审批回执');
  api.getEnterprise.mockResolvedValueOnce({
    canWrite: true,
    canReplay: true,
    connector: null,
    receipts: [second],
  });
  await user.click(screen.getByRole('button', { name: '重新加载' }));
  await screen.findByRole('button', { name: /深圳住宿核对/ });
  expect(screen.queryByRole('button', { name: /上海住宿超标复核/ })).toBeNull();
});

it('请求结果未知时重用原键，旧幂等回执不会覆盖已读取的新云端版本', async () => {
  const user = userEvent.setup();
  const api = stub();
  let written: Stage12DesktopNote | undefined;
  api.saveDesktopNote.mockImplementationOnce(({ text, deviceId }) => {
    written = { ...cloud, text, audit: [{ ...cloud.audit[0]!, deviceId }] };
    return Promise.reject(error(503, 'upstream_unavailable'));
  });
  const view = mount(api);
  await selectAndPull(user);
  await queue(user);
  await user.click(screen.getByRole('button', { name: '同步到云端' }));
  expect((await screen.findByRole('alert')).textContent).toContain(
    '重试会继续提交同一次本地记录。',
  );
  const sent = api.saveDesktopNote.mock.calls[0];
  view.unmount();

  const latest = { ...cloud, version: 2, text: '稍晚写入的云端版本' };
  api.getDesktopNote.mockResolvedValue(latest);
  api.saveDesktopNote.mockResolvedValue(written!);
  mount(api);
  await selectAndPull(user);
  await user.click(await screen.findByRole('button', { name: '同步到云端' }));
  await screen.findByText('核对备注已同步。');
  expect(api.saveDesktopNote.mock.calls[1]?.slice(0, 2)).toEqual(sent?.slice(0, 2));
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe(latest.text);
});

it('比较同一份本机和云端备注，明确合并后生成新键，完成后进入审计并恢复焦点', async () => {
  const user = userEvent.setup();
  const api = stub();
  api.saveDesktopNote.mockRejectedValueOnce(error(409, 'invalid_request'));
  mount(api);
  await selectAndPull(user);
  await queue(user);
  api.getDesktopNote.mockResolvedValue(cloud);
  await user.click(screen.getByRole('button', { name: '同步到云端' }));
  const heading = await screen.findByRole('heading', { name: '核对备注有新版本' });
  expect(document.activeElement).toBe(heading);
  expect(screen.getByText('基于 v0')).toBeTruthy();
  expect(screen.getByText('本机草稿内容')).toBeTruthy();
  expect(screen.getByText(cloud.text)).toBeTruthy();
  const mergeButton = screen.getByRole('button', { name: '合并备注' });
  await user.click(mergeButton);
  const merge = screen.getByRole('textbox', { name: '合并后的备注' });
  expect(document.activeElement).toBe(merge);
  fireEvent.change(merge, { target: { value: '已核对双方记录' } });
  await user.click(screen.getByRole('button', { name: '合并后保存' }));
  await screen.findByText('合并草稿已保存到本机，可以同步到云端。');
  expect(api.saveDesktopNote).toHaveBeenCalledTimes(1);

  api.saveDesktopNote.mockImplementation(({ deviceId, text }) =>
    Promise.resolve({
      ...cloud,
      version: 2,
      text,
      audit: [
        ...cloud.audit,
        { version: 2, deviceId, requestId: 'merge-write', occurredAt: createdAt },
      ],
    }),
  );
  await user.click(screen.getByRole('button', { name: '同步到云端' }));
  await screen.findByText('核对备注已同步。');
  expect(api.saveDesktopNote.mock.calls[1]?.[0]).toMatchObject({
    baseVersion: 1,
    text: '已核对双方记录',
  });
  expect(api.saveDesktopNote.mock.calls[0]?.[1]).not.toBe(api.saveDesktopNote.mock.calls[1]?.[1]);
  const audit = screen.getByRole('button', { name: '查看审计' });
  await user.click(audit);
  const list = screen.getByRole('region', { name: '备注审计' });
  expect(document.activeElement).toBe(within(list).getByRole('heading'));
  expect(
    within(list)
      .getAllByRole('listitem')
      .map((row) => row.textContent?.slice(0, 2)),
  ).toEqual(['v1', 'v2']);
  await user.click(within(list).getByRole('button', { name: '返回备注' }));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '查看审计' }));
});

it('只读可查看备注审计，禁止编辑、保存或同步', async () => {
  const user = userEvent.setup();
  const api = stub();
  api.getDesktopNote.mockResolvedValue({ ...cloud, canWrite: false });
  mount(api);
  await selectAndPull(user);
  expect(await screen.findByText('当前权限仅可查看备注和审计。')).toBeTruthy();
  expect(screen.getByText(cloud.text)).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: '保存到本机' })).toBeNull();
  expect(screen.queryByRole('button', { name: '同步到云端' })).toBeNull();
  await user.click(screen.getByRole('button', { name: '查看审计' }));
  expect(screen.getByText('first-write')).toBeTruthy();
});

it('另一标签同步备注后拉取对应审计，失败可以重试', async () => {
  const user = userEvent.setup();
  const api = stub();
  mount(api);
  await selectAndPull(user);
  await screen.findByRole('textbox', { name: '核对备注内容' });
  await act(async () => {
    const queued = await updateDraft(scope, { kind: 'save', text: cloud.text }, false);
    await updateDraft(
      scope,
      { kind: 'ack', key: queued.pending!.key, version: cloud.version, text: cloud.text },
      false,
    );
    window.dispatchEvent(new StorageEvent('storage', { key: draftKey(scope) }));
  });
  await screen.findByText('已同步');
  api.getDesktopNote
    .mockRejectedValueOnce(error(503, 'upstream_unavailable'))
    .mockResolvedValueOnce(cloud);

  await user.click(screen.getByRole('button', { name: '查看审计' }));
  const audit = within(screen.getByRole('region', { name: '备注审计' }));
  expect(audit.queryByText('暂无备注审计。')).toBeNull();
  expect((await audit.findByRole('alert')).textContent).toContain('无法拉取备注审计');
  await user.click(audit.getByRole('button', { name: '重试拉取审计' }));
  await audit.findByText('first-write');
  expect(audit.queryByRole('alert')).toBeNull();
});

it('向工作区切换入口报告未保存输入，保存到本机后解除保护', async () => {
  const user = userEvent.setup();
  const onUnsavedChange = vi.fn();
  render(
    <SyncDraft
      api={stub()}
      workspaceId={scope.workspaceId}
      native={false}
      onUnsavedChange={onUnsavedChange}
    />,
  );
  await selectAndPull(user);
  const input = await screen.findByRole('textbox', { name: '核对备注内容' });
  fireEvent.change(input, { target: { value: '尚未保存' } });
  expect(onUnsavedChange).toHaveBeenLastCalledWith(true);
  await user.click(screen.getByRole('button', { name: '保存到本机' }));
  await screen.findByText('草稿已保存到本机。');
  expect(onUnsavedChange).toHaveBeenLastCalledWith(false);
});

it('浏览器独占锁只接纳一次排队，冲突出现后，同键迟到 ACK 不清草稿', async () => {
  const starting = await updateDraft(scope, { kind: 'read' }, false);
  const tries = await Promise.allSettled([
    updateDraft(scope, { kind: 'save', text: '首先排队' }, false, starting),
    updateDraft(scope, { kind: 'save', text: '并发编辑' }, false, starting),
  ]);
  expect(tries[0]?.status).toBe('fulfilled');
  const concurrent = tries[1];
  expect(concurrent?.status).toBe('rejected');
  if (concurrent?.status === 'rejected')
    expect(concurrent.reason).toBeInstanceOf(DraftChangedError);
  const queued = await updateDraft(scope, { kind: 'read' }, false);
  const { key, text } = queued.pending!;
  const compared = await updateDraft(
    scope,
    { kind: 'conflict', key, version: 2, text: '云端第二版' },
    false,
  );
  const replay = await updateDraft(scope, { kind: 'ack', key, version: 1, text }, false);
  expect(replay).toEqual(compared);
  expect(await updateDraft(scope, { kind: 'accept' }, false, compared)).toMatchObject({
    version: 2,
    text: '云端第二版',
    pending: null,
    conflict: null,
  });
});

it('另一标签改动基线时保留未保存输入并要求重新核对后才能保存', async () => {
  const user = userEvent.setup();
  mount(stub());
  await selectAndPull(user);
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox');
  fireEvent.change(input, { target: { value: '没有保存的输入' } });
  await act(async () => {
    await updateDraft(scope, { kind: 'refresh', version: 1, text: '新版云端备注' }, false);
    window.dispatchEvent(new StorageEvent('storage', { key: draftKey(scope) }));
  });
  expect(await screen.findByText('当前回执已有更新。未保存的输入仍保留。')).toBeTruthy();
  expect(input.value).toBe('没有保存的输入');
  const button = screen.getByRole<HTMLButtonElement>('button', { name: '保存到本机' });
  expect(button.disabled).toBe(true);
  await user.click(screen.getByRole('button', { name: '按当前版本继续编辑' }));
  expect(button.disabled).toBe(false);
});

it('原生保存一次性传入所审阅快照，存储失败时反馈且保留输入', async () => {
  const user = userEvent.setup();
  const local: LocalDraft = {
    ...scope,
    text: '',
    version: 0,
    pending: null,
    conflict: null,
    deviceId: 'native-device',
  };
  const invoke = vi.mocked(invokeDesktop);
  invoke.mockResolvedValue(local);
  mount(stub(), true);
  await selectAndPull(user);
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox');
  fireEvent.change(input, { target: { value: '写入前保存这段输入' } });
  invoke.mockRejectedValueOnce('draft_changed');
  await user.click(screen.getByRole('button', { name: '保存到本机' }));
  await screen.findByText('另一窗口已更新本机草稿');
  expect(input.value).toBe('写入前保存这段输入');
  expect(invoke).toHaveBeenCalledWith('desktop_local', {
    action: { ...scope, kind: 'save', text: '写入前保存这段输入' },
    expected: { version: 0, text: '', pendingKey: null, conflict: null },
  });
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '导出核对记录' }).disabled).toBe(
      false,
    ),
  );
  await user.click(screen.getByRole('button', { name: '导出核对记录' }));
  await screen.findByText('核对记录已导出到应用数据目录。');
  expect(invoke).toHaveBeenLastCalledWith('desktop_local', {
    action: { ...scope, kind: 'export' },
  });
});
