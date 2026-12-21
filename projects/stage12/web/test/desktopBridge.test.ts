// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { desktopApi, invokeDesktop, isDesktop } from '../src/desktopBridge';

afterEach(() => vi.unstubAllGlobals());

it('普通浏览器没有桌面 IPC，不能替代原生窗口导出', async () => {
  expect(isDesktop()).toBe(false);
  await expect(invokeDesktop('desktop_local', { action: { kind: 'export' } })).rejects.toThrow(
    '桌面',
  );
});

it('桌面窗口只传相对地址、备注和幂等键，冲突保留 Edge 的状态码', async () => {
  const note = {
    workspaceId: 'ws',
    eventId: 'evt',
    text: '核对完毕',
    baseVersion: 0,
    deviceId: 'd1',
  };
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ status: 200, body: { workspaces: [{ id: 'ws', name: '运营中心' }] } })
    .mockResolvedValueOnce({ status: 200, body: { receipts: [] } })
    .mockResolvedValueOnce({ status: 200, body: { version: 0 } })
    .mockResolvedValueOnce({
      status: 409,
      body: {
        error: {
          code: 'invalid_request',
          message: '云端版本已更新',
          retryable: false,
          requestId: 'req',
        },
      },
    });
  vi.stubGlobal('__TAURI__', { core: { invoke } });
  expect(isDesktop()).toBe(true);
  const api = desktopApi();
  expect(await api.listWorkspaces()).toEqual([{ id: 'ws', name: '运营中心' }]);
  expect((await api.getEnterprise('ws')).receipts).toEqual([]);
  expect((await api.getDesktopNote('ws', 'evt')).version).toBe(0);
  await expect(api.saveDesktopNote(note, 'op-1')).rejects.toMatchObject({
    status: 409,
    code: 'invalid_request',
  });
  expect(invoke.mock.calls).toEqual([
    ['desktop_request', { request: { path: '/v1/workspaces' } }],
    ['desktop_request', { request: { path: '/v1/enterprise?workspaceId=ws' } }],
    ['desktop_request', { request: { path: '/v1/desktop/notes?workspaceId=ws&eventId=evt' } }],
    ['desktop_request', { request: { path: '/v1/desktop/notes', body: note, key: 'op-1' } }],
  ]);
});

it('已取消的读取不再进入桌面命令', async () => {
  const invoke = vi.fn();
  vi.stubGlobal('__TAURI__', { core: { invoke } });
  await expect(desktopApi().listWorkspaces(AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(invoke).not.toHaveBeenCalled();
});

it('桌面读取授权租户，仅向 Rust 传选定租户并保留网关拒绝', async () => {
  const directory = {
    defaultTenantId: 'g2-demo',
    tenants: [{ id: 'g2-demo', name: '晴川商旅', canWrite: true }],
  };
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ status: 200, body: directory })
    .mockResolvedValueOnce({
      status: 403,
      body: { error: { code: 'forbidden', message: '无法访问', retryable: false } },
    });
  vi.stubGlobal('__TAURI__', { core: { invoke } });

  expect(await desktopApi().listTenants()).toEqual(directory);
  const scoped = desktopApi('other');
  await expect(scoped.listWorkspaces()).rejects.toMatchObject({ status: 403 });
  expect(scoped).not.toHaveProperty('createWorkspace');
  expect(scoped).not.toHaveProperty('createProject');
  expect(invoke.mock.calls).toEqual([
    ['desktop_request', { request: { path: '/v1/tenants' } }],
    ['desktop_request', { request: { path: '/v1/workspaces', tenantId: 'other' } }],
  ]);
});

it('读取期间取消时丢弃迟到的桌面响应', async () => {
  const pending = Promise.withResolvers<unknown>();
  const invoke = vi.fn(() => pending.promise);
  vi.stubGlobal('__TAURI__', { core: { invoke } });
  const controller = new AbortController();

  const workspaces = desktopApi().listWorkspaces(controller.signal);
  expect(invoke).toHaveBeenCalledTimes(1);
  controller.abort();
  pending.resolve({ status: 200, body: { workspaces: [] } });
  await expect(workspaces).rejects.toMatchObject({ name: 'AbortError' });
});
