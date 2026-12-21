import { createApi } from './api';
import type { G7Api, SyncApi, WorkbenchApi } from './api';

interface TauriWindow extends Window {
  __TAURI__?: {
    core: { invoke<T>(command: string, payload: Record<string, unknown>): Promise<T> };
  };
}

function bridge() {
  return (window as TauriWindow).__TAURI__?.core;
}

export function isDesktop(): boolean {
  return typeof bridge()?.invoke === 'function';
}

export async function invokeDesktop<T>(
  command: 'desktop_local' | 'desktop_request',
  payload: Record<string, unknown>,
): Promise<T> {
  const core = bridge();
  if (!core) throw new Error('当前窗口无法访问桌面服务。');
  return core.invoke<T>(command, payload);
}

// Rust 只接收核对操作和选定的租户编号，由 Rust 附上请求 Edge 的凭据。
export function desktopApi(
  tenantId?: string,
): SyncApi & Pick<WorkbenchApi, 'listWorkspaces'> & Pick<G7Api, 'listTenants'> {
  const api = createApi('', async (path, init) => {
    init?.signal?.throwIfAborted();
    if (typeof path !== 'string') throw new TypeError('桌面请求必须使用相对地址。');
    const request: { path: string; tenantId?: string; body?: unknown; key?: string | null } = {
      path,
      ...(tenantId === undefined ? {} : { tenantId }),
    };
    if (init?.method === 'POST') {
      if (typeof init.body !== 'string')
        throw new TypeError('桌面 POST 请求体必须是 JSON 字符串。');
      request.body = JSON.parse(init.body);
      request.key = new Headers(init.headers).get('Idempotency-Key');
    }
    const result = await invokeDesktop<{ status: number; body: unknown }>('desktop_request', {
      request,
    });
    init?.signal?.throwIfAborted();
    return Response.json(result.body, { status: result.status });
  });
  return {
    listTenants: (signal) => api.listTenants(signal),
    listWorkspaces: (signal) => api.listWorkspaces(signal),
    getEnterprise: (workspaceId, signal) => api.getEnterprise(workspaceId, signal),
    getDesktopNote: (workspaceId, eventId, signal) =>
      api.getDesktopNote(workspaceId, eventId, signal),
    saveDesktopNote: (body, key, signal) => api.saveDesktopNote(body, key, signal),
  };
}
