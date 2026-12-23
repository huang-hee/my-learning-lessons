// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { SpaceSwitcher } from '../src/SpaceSwitcher';

const defaultTenantId = 'legacy/default';
const defaultWorkspace = { id: 'base', name: '运营中心' };
const created = { id: 'new', name: '华东报销' };
const tenants = [
  { id: defaultTenantId, name: '晴川商旅', canWrite: true },
  { id: 'haijia', name: '海岬商贸', canWrite: false },
];

function fixture() {
  const listTenants = vi.fn().mockResolvedValue({ tenants, defaultTenantId });
  const createWorkspace = vi.fn().mockResolvedValue(created);
  const root = { listTenants, listWorkspaces: vi.fn().mockResolvedValue([defaultWorkspace]) };
  const other = { listTenants, listWorkspaces: vi.fn().mockResolvedValue([defaultWorkspace]) };
  const createApiForTenant = vi.fn((tenantId?: string) => (tenantId ? other : root));
  const onSwitch = vi.fn();
  return { createApiForTenant, onSwitch, root, other, createWorkspace };
}

beforeEach(() => {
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
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

it('按租户显示同名工作区，可切到只读租户，默认租户不发选择头', async () => {
  const user = userEvent.setup();
  const { createApiForTenant, onSwitch, root, other } = fixture();
  render(
    <SpaceSwitcher
      createApiForTenant={createApiForTenant}
      workspace={defaultWorkspace}
      onSwitch={onSwitch}
    />,
  );
  const trigger = screen.getByRole('button', { name: '切换空间' });
  expect(root.listTenants).not.toHaveBeenCalled();
  await user.click(trigger);
  expect(await screen.findByText('当前工作区')).toBeTruthy();
  expect(root.listWorkspaces).toHaveBeenCalledOnce();
  expect(other.listWorkspaces).toHaveBeenCalledOnce();
  expect(createApiForTenant).not.toHaveBeenCalledWith(defaultTenantId);
  const readOnly = within(await screen.findByRole('region', { name: '海岬商贸' }));
  expect(readOnly.getByText('只读')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '新建工作区' })).toBeNull();
  await user.click(await readOnly.findByRole('button', { name: '切换到 海岬商贸 / 运营中心' }));
  expect(onSwitch).toHaveBeenCalledWith(
    {
      defaultTenantId,
      tenantId: 'haijia',
      tenantName: '海岬商贸',
      workspace: defaultWorkspace,
    },
    expect.any(AbortSignal),
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('顶栏按钮可用键盘打开，长名称保留全称且关闭后焦点回到按钮', async () => {
  const user = userEvent.setup();
  const { createApiForTenant, onSwitch } = fixture();
  const tenantName = '晴川商旅个人工作区与跨部门差旅审批团队';
  const workspace = { ...defaultWorkspace, name: '年度国际差旅与跨区域住宿费用复核工作区' };
  const context = `${tenantName} / ${workspace.name}`;
  render(
    <SpaceSwitcher
      createApiForTenant={createApiForTenant}
      tenantName={tenantName}
      workspace={workspace}
      onSwitch={onSwitch}
    />,
  );
  const trigger = screen.getByRole('button', { name: '切换空间', description: context });
  expect(within(trigger).getByTitle(context)).toBeTruthy();
  await user.tab();
  expect(document.activeElement).toBe(trigger);
  await user.keyboard('{Enter}');
  const dialog = await screen.findByRole('dialog', { name: '切换空间' });
  expect(within(dialog).getByText(context)).toBeTruthy();
  await user.click(within(dialog).getByRole('button', { name: '关闭' }));
  expect(document.activeElement).toBe(trigger);
});

it('有未保存输入时只在明确放弃后尝试切换，切换失败允许重试', async () => {
  const user = userEvent.setup();
  const { createApiForTenant, onSwitch } = fixture();
  onSwitch.mockRejectedValueOnce(new Error('暂时不可用'));
  render(
    <SpaceSwitcher
      createApiForTenant={createApiForTenant}
      workspace={defaultWorkspace}
      onSwitch={onSwitch}
      hasUnsaved
    />,
  );
  const trigger = screen.getByRole('button', { name: '切换空间' });
  const chooseOther = async () => {
    await user.click(trigger);
    await user.click(await screen.findByRole('button', { name: '切换到 海岬商贸 / 运营中心' }));
  };
  await chooseOther();
  const keep = screen.getByRole('button', { name: '继续编辑' });
  expect(document.activeElement).toBe(keep);
  await user.click(keep);
  expect(onSwitch).not.toHaveBeenCalled();

  await chooseOther();
  await user.click(screen.getByRole('button', { name: '放弃修改并切换' }));
  expect(await screen.findByText('未能切换空间')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '重试切换' }));
  await user.click(screen.getByRole('button', { name: '放弃修改并切换' }));
  expect(onSwitch).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('在当前租户创建并切换，新建已成功时重试只执行切换', async () => {
  const user = userEvent.setup();
  const { createApiForTenant, onSwitch, root, other, createWorkspace } = fixture();
  createApiForTenant.mockImplementation((tenantId) =>
    tenantId ? other : { ...root, createWorkspace },
  );
  onSwitch.mockRejectedValueOnce(new Error('目标工作区暂时未加载'));
  render(
    <SpaceSwitcher
      createApiForTenant={createApiForTenant}
      workspace={defaultWorkspace}
      onSwitch={onSwitch}
    />,
  );
  await user.click(screen.getByRole('button', { name: '切换空间' }));
  await user.click(await screen.findByRole('button', { name: '新建工作区' }));
  const input = screen.getByRole('textbox', { name: '工作区名称' });
  expect(document.activeElement).toBe(input);
  await user.type(input, ' 华东报销 ');
  await user.click(screen.getByRole('button', { name: '创建并切换' }));
  await screen.findByText('未能切换空间');
  await user.click(screen.getByRole('button', { name: '重试切换' }));
  expect(createWorkspace).toHaveBeenCalledExactlyOnceWith('华东报销', expect.any(AbortSignal));
  expect(onSwitch).toHaveBeenCalledTimes(2);
  expect(onSwitch).toHaveBeenLastCalledWith(
    { defaultTenantId, tenantId: defaultTenantId, tenantName: '晴川商旅', workspace: created },
    expect.any(AbortSignal),
  );
});

it('一个租户的列表加载失败时另一个仍可用，重试后恢复失败分组', async () => {
  const user = userEvent.setup();
  const { createApiForTenant, onSwitch, other } = fixture();
  other.listWorkspaces.mockRejectedValueOnce(
    new ApiError(503, { code: 'upstream_unavailable', message: '暂时不可用', retryable: true }),
  );
  render(
    <SpaceSwitcher
      createApiForTenant={createApiForTenant}
      workspace={defaultWorkspace}
      onSwitch={onSwitch}
    />,
  );
  await user.click(screen.getByRole('button', { name: '切换空间' }));
  await screen.findByText('当前工作区');
  expect(await screen.findByText('无法加载此租户的工作区。')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '重新加载空间' }));
  await screen.findByRole('button', { name: '切换到 海岬商贸 / 运营中心' });
});

it('创建遇到同名工作区时保留名称，允许改名后再创建', async () => {
  const user = userEvent.setup();
  const { createApiForTenant, onSwitch, root, other, createWorkspace } = fixture();
  createApiForTenant.mockImplementation((tenantId) =>
    tenantId ? other : { ...root, createWorkspace },
  );
  createWorkspace.mockRejectedValueOnce(
    new ApiError(409, { code: 'invalid_request', message: '重名', retryable: false }),
  );
  render(
    <SpaceSwitcher
      createApiForTenant={createApiForTenant}
      workspace={defaultWorkspace}
      onSwitch={onSwitch}
    />,
  );
  await user.click(screen.getByRole('button', { name: '切换空间' }));
  await user.click(await screen.findByRole('button', { name: '新建工作区' }));
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: '工作区名称' });
  await user.type(input, defaultWorkspace.name);
  await user.click(screen.getByRole('button', { name: '创建并切换' }));
  await screen.findByText('此租户下已有同名工作区。请改名，或返回列表核对。');
  const retryInput = screen.getByRole<HTMLInputElement>('textbox', { name: '工作区名称' });
  expect(retryInput.value).toEqual(defaultWorkspace.name);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '创建并切换' }).disabled).toBe(true);
  expect(onSwitch).not.toHaveBeenCalled();
  await user.clear(retryInput);
  await user.type(retryInput, created.name);
  await user.click(screen.getByRole('button', { name: '创建并切换' }));
  expect(onSwitch).toHaveBeenCalledOnce();
});

it('凭据默认租户不可读时，只显示并查询已授权的租户', async () => {
  const user = userEvent.setup();
  const { createApiForTenant, onSwitch, root, other } = fixture();
  root.listTenants.mockResolvedValueOnce({ tenants: tenants.slice(1), defaultTenantId });
  render(<SpaceSwitcher createApiForTenant={createApiForTenant} onSwitch={onSwitch} />);
  await user.click(screen.getByRole('button', { name: '切换空间' }));
  await screen.findByRole('button', { name: '切换到 海岬商贸 / 运营中心' });
  expect(root.listWorkspaces).not.toHaveBeenCalled();
  expect(other.listWorkspaces).toHaveBeenCalledOnce();
  expect(screen.queryByRole('region', { name: '晴川商旅' })).toBeNull();
});

it('无可读租户时展示空态，不额外发出工作区请求', async () => {
  const user = userEvent.setup();
  const { createApiForTenant, onSwitch, root, other } = fixture();
  root.listTenants.mockResolvedValueOnce({ tenants: [], defaultTenantId });
  render(<SpaceSwitcher createApiForTenant={createApiForTenant} onSwitch={onSwitch} />);
  await user.click(screen.getByRole('button', { name: '切换空间' }));
  await screen.findByText('暂无可访问的租户。');
  expect(root.listWorkspaces).not.toHaveBeenCalled();
  expect(other.listWorkspaces).not.toHaveBeenCalled();
});

it('切换很慢时可以取消并留在原空间，晚到的结果不再切换', async () => {
  const user = userEvent.setup();
  const { createApiForTenant, onSwitch } = fixture();
  let signal!: AbortSignal;
  let finish!: () => void;
  onSwitch.mockImplementationOnce((_next: unknown, next: AbortSignal) => {
    signal = next;
    return new Promise<void>((resolve) => {
      finish = resolve;
    });
  });
  render(
    <SpaceSwitcher
      createApiForTenant={createApiForTenant}
      workspace={defaultWorkspace}
      onSwitch={onSwitch}
    />,
  );
  await user.click(screen.getByRole('button', { name: '切换空间' }));
  const target = { name: '切换到 海岬商贸 / 运营中心' };
  await user.click(await screen.findByRole('button', target));
  await user.click(screen.getByRole('button', { name: '取消' }));
  expect(signal.aborted).toBe(true);
  expect(await screen.findByRole('button', target)).toBeTruthy();
  finish();
  await Promise.resolve();
  expect(screen.getByRole('dialog', { name: '切换空间' })).toBeTruthy();

  await user.click(screen.getByRole('button', target));
  expect(onSwitch).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('切换时按 Esc 取消，取消创建后重新读取工作区列表', async () => {
  const user = userEvent.setup();
  const { createApiForTenant, onSwitch, root, other, createWorkspace } = fixture();
  createApiForTenant.mockImplementation((tenantId) =>
    tenantId ? other : { ...root, createWorkspace },
  );
  createWorkspace.mockReturnValueOnce(new Promise(() => undefined));
  render(
    <SpaceSwitcher
      createApiForTenant={createApiForTenant}
      workspace={defaultWorkspace}
      onSwitch={onSwitch}
    />,
  );
  await user.click(screen.getByRole('button', { name: '切换空间' }));
  await user.click(await screen.findByRole('button', { name: '新建工作区' }));
  await user.type(screen.getByRole('textbox', { name: '工作区名称' }), created.name);
  await user.click(screen.getByRole('button', { name: '创建并切换' }));
  root.listWorkspaces.mockResolvedValue([defaultWorkspace, created]);
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(await screen.findByRole('button', { name: '切换到 晴川商旅 / 华东报销' })).toBeTruthy();
  expect(onSwitch).not.toHaveBeenCalled();
});

it('工作区数量已满时说明上限，不提示改名', async () => {
  const user = userEvent.setup();
  const { createApiForTenant, onSwitch, root, other, createWorkspace } = fixture();
  createApiForTenant.mockImplementation((tenantId) =>
    tenantId ? other : { ...root, createWorkspace },
  );
  createWorkspace.mockRejectedValueOnce(
    new ApiError(409, {
      code: 'invalid_request',
      message: '工作区数量已达上限',
      retryable: false,
      details: { reason: 'quota_exceeded', resource: 'workspaces', limit: 20 },
    }),
  );
  render(
    <SpaceSwitcher
      createApiForTenant={createApiForTenant}
      workspace={defaultWorkspace}
      onSwitch={onSwitch}
    />,
  );
  await user.click(screen.getByRole('button', { name: '切换空间' }));
  await user.click(await screen.findByRole('button', { name: '新建工作区' }));
  await user.type(screen.getByRole('textbox', { name: '工作区名称' }), created.name);
  await user.click(screen.getByRole('button', { name: '创建并切换' }));
  expect(await screen.findByText('工作区数量已达上限。')).toBeTruthy();
  expect(screen.queryByText(/同名工作区/)).toBeNull();
});
