// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Stage12EnterpriseReceipt } from '@mll/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DesktopWindow } from '../src/DesktopWindow';
import type { LocalDraft } from '../src/syncDraftStorage';

const original = { id: 'travel-default', name: '运营中心' };
const sibling = { id: 'travel-sibling', name: '差旅复核' };
const other = { id: 'trade-default', name: '运营中心' };
const directory = {
  defaultTenantId: 'legacy/default',
  tenants: [
    { id: 'legacy/default', name: '晴川商旅', canWrite: true },
    { id: 'g7-demo', name: '海岬商贸', canWrite: true },
  ],
};
const eventId = 'receipt-1';
const titles = {
  [original.id]: '晴川运营回执',
  [sibling.id]: '差旅复核回执',
  [other.id]: '海岬运营回执',
};

function receipt(workspaceId: string): Stage12EnterpriseReceipt {
  const title = titles[workspaceId];
  if (!title) throw new Error('未预期的工作区。');
  return {
    workspaceId,
    eventId,
    runId: null,
    ticketId: 'WO-1001',
    title,
    externalId: 'INC-123',
    customerId: 'CRM-042',
    decision: 'APPROVED',
    scenario: 'always_fail',
    traceId: 'trace-1',
    createdAt: '2026-12-18T09:41:02.000Z',
    localStatus: 'approved',
    deliveries: [],
    audit: [],
  };
}

type BridgePayload = {
  request?: { path: string; tenantId?: string };
  action?: { kind: string; workspaceId: string; eventId: string; text?: string };
};

function stubBridge(accessibleTenants = directory.tenants) {
  const drafts = new Map<string, LocalDraft>();
  let failNextOtherList = false;
  function handleInvoke(command: string, { request, action }: BridgePayload) {
    if (command === 'desktop_local' && action) {
      const { workspaceId, eventId } = action;
      const key = `${workspaceId}/${eventId}`;
      const draft = drafts.get(key) ?? {
        workspaceId,
        eventId,
        deviceId: 'native-device',
        version: 0,
        text: '',
        pending: null,
        conflict: null,
      };
      if (action.kind === 'save') {
        const next = {
          ...draft,
          pending: { key: 'op-1', baseVersion: 0, text: action.text ?? '' },
        };
        drafts.set(key, next);
        return next;
      }
      return draft;
    }
    if (command !== 'desktop_request' || !request) throw new Error('未预期的桌面请求。');
    const { path, tenantId } = request;
    const ok = (body: unknown) => ({ status: 200, body });
    if (path === '/v1/tenants') return ok({ ...directory, tenants: accessibleTenants });
    const workspaces = tenantId === 'g7-demo' ? [other] : [original, sibling];
    if (path === '/v1/workspaces') {
      if (!accessibleTenants.some(({ id }) => id === (tenantId ?? directory.defaultTenantId))) {
        return { status: 403, body: { error: { code: 'forbidden', message: '租户不可读取' } } };
      }
      if (tenantId === 'g7-demo' && failNextOtherList) {
        failNextOtherList = false;
        return { status: 403, body: { error: { code: 'forbidden', message: '目标已不可用' } } };
      }
      return ok({ workspaces });
    }
    const url = new URL(path, 'http://example.test');
    const workspaceId = url.searchParams.get('workspaceId');
    if (!workspaceId || !workspaces.some(({ id }) => id === workspaceId))
      throw new Error('桌面请求的租户和工作区不匹配。');
    if (url.pathname === '/v1/enterprise') return ok({ receipts: [receipt(workspaceId)] });
    if (url.pathname === '/v1/desktop/notes') {
      return ok({ workspaceId, eventId, version: 0, text: '', audit: [], canWrite: true });
    }
    throw new Error('未预期的桌面请求。');
  }
  const invoke = vi.fn((command: string, payload: BridgePayload) =>
    Promise.resolve().then(() => handleInvoke(command, payload)),
  );
  vi.stubGlobal('__TAURI__', { core: { invoke } });
  return { invoke, failNextOtherList: () => (failNextOtherList = true) };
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
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

type User = ReturnType<typeof userEvent.setup>;

async function openSpace(user: User, name: string) {
  await user.click(screen.getByRole('button', { name: '切换空间' }));
  const dialog = screen.getByRole('dialog');
  return within(dialog).findByRole('button', { name: `切换到 ${name}` });
}

async function pull(user: User, title: string) {
  await user.click(await screen.findByRole('button', { name: new RegExp(title) }));
  await user.click(screen.getByRole('button', { name: '在线拉取' }));
}

it('凭据默认租户不可读时，桌面显式选择首个可读租户', async () => {
  const { invoke } = stubBridge(directory.tenants.slice(1));
  render(<DesktopWindow />);

  await screen.findByRole('button', { name: /海岬运营回执/ });
  const header = screen.getByRole('banner', { name: '工作台顶栏' });
  const trigger = within(header).getByRole('button', {
    name: '切换空间',
    description: '海岬商贸 / 运营中心',
  });
  expect(header.lastElementChild).toBe(trigger);
  expect(trigger.previousElementSibling?.textContent).toBe('本地演示');
  expect(screen.getAllByRole('button', { name: '切换空间' })).toEqual([trigger]);
  expect(within(screen.getByRole('main')).getByText('海岬商贸 / 运营中心')).toBeTruthy();
  expect(invoke.mock.calls).toEqual([
    ['desktop_request', { request: { path: '/v1/tenants' } }],
    ['desktop_request', { request: { path: '/v1/workspaces', tenantId: 'g7-demo' } }],
    [
      'desktop_request',
      { request: { path: '/v1/enterprise?workspaceId=trade-default', tenantId: 'g7-demo' } },
    ],
  ]);
});

it('桌面列出空租户目录的说明，不请求凭据默认工作区', async () => {
  const { invoke } = stubBridge([]);
  render(<DesktopWindow />);

  await screen.findByRole('heading', { name: '没有可访问的租户' });
  expect(screen.getByRole('button', { name: '重新连接' })).toBeTruthy();
  expect(invoke.mock.calls).toEqual([['desktop_request', { request: { path: '/v1/tenants' } }]]);
});

it('桌面切换租户及同租户工作区后，回到原区仍能读回本机待发稿', async () => {
  const { invoke } = stubBridge();
  const user = userEvent.setup();
  render(<DesktopWindow />);

  await pull(user, '晴川运营回执');
  fireEvent.change(await screen.findByRole('textbox', { name: '核对备注内容' }), {
    target: { value: '只属于晴川运营中心的待发稿' },
  });
  await user.click(screen.getByRole('button', { name: '保存到本机' }));
  await screen.findByText('草稿已保存到本机。');

  await user.click(await openSpace(user, '晴川商旅 / 差旅复核'));
  await screen.findByRole('button', { name: /差旅复核回执/ });
  await user.click(await openSpace(user, '海岬商贸 / 运营中心'));
  await pull(user, '海岬运营回执');
  expect(screen.queryByText('只属于晴川运营中心的待发稿')).toBeNull();

  await user.click(await openSpace(user, '晴川商旅 / 运营中心'));
  await pull(user, '晴川运营回执');
  await screen.findByText('只属于晴川运营中心的待发稿');

  expect(invoke).toHaveBeenCalledWith('desktop_request', {
    request: { path: '/v1/enterprise?workspaceId=trade-default', tenantId: 'g7-demo' },
  });
  expect(invoke.mock.calls.some(([, { request }]) => request?.tenantId === 'legacy/default')).toBe(
    false,
  );
});

it('桌面切换需确认未保存输入，目标复核失败时保留输入与原区', async () => {
  const { failNextOtherList } = stubBridge();
  const user = userEvent.setup();
  render(<DesktopWindow />);
  await pull(user, '晴川运营回执');
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '核对备注内容' });
  fireEvent.change(input, { target: { value: '尚未保存的原区输入' } });

  await user.click(await openSpace(user, '海岬商贸 / 运营中心'));
  await user.click(screen.getByRole('button', { name: '继续编辑' }));
  expect(input.value).toBe('尚未保存的原区输入');

  await user.click(await openSpace(user, '海岬商贸 / 运营中心'));
  failNextOtherList();
  await user.click(screen.getByRole('button', { name: '放弃修改并切换' }));
  await within(screen.getByRole('dialog')).findByText('未能切换空间');
  await user.click(screen.getByRole('button', { name: '关闭' }));
  expect(screen.getByRole('textbox', { name: '核对备注内容' })).toBe(input);
  expect(input.value).toBe('尚未保存的原区输入');
});
