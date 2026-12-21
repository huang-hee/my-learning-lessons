import { createApi } from './api';
import type { SyncApi, WorkbenchApi } from './api';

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

// 仅传相对路径、原操作和幂等键。Rust 检查允许的路径，并在请求 Edge 时附上凭据。
export function desktopApi(): SyncApi & Pick<WorkbenchApi, 'listWorkspaces'> {
  return createApi('', async (path, init) => {
    init?.signal?.throwIfAborted();
    const request: { path: RequestInfo | URL; body?: unknown; key?: string | null } = { path };
    if (init?.method === 'POST') {
      if (typeof init.body !== 'string')
        throw new TypeError('桌面 POST 请求体必须是 JSON 字符串。');
      request.body = JSON.parse(init.body);
      request.key = new Headers(init.headers).get('Idempotency-Key');
    }
    const result = await invokeDesktop<{ status: number; body: unknown }>('desktop_request', {
      request,
    });
    return Response.json(result.body, { status: result.status });
  });
}
