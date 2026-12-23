/**
 * 判题不启动 Electron，用这几个假对象接住主进程和预加载的调用。
 *
 * 只模拟本课用到的方法，和真实对象的差别：
 * - 假 ipcMain 直接调用处理函数，不做结构化克隆，也不会拦下重复登记的频道。
 * - 假窗口只记下选项和登记的回调，不会真的打开沙箱、导航或加载页面，也不执行内容安全策略。
 * - 假窗口和假会话上没有列出来的方法可以调用，只是什么也不做。更严的设置不会因此判错，也不会加分。
 * - 假 contextBridge 只记下交出去的对象，不会复制和冻结它。
 * 这些行为由 Electron 自己保证，用 examples/injected 在真实窗口里看。
 */
import { vi } from 'vitest';
import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  IpcMain,
  WebContents,
} from 'electron';

type InvokeHandler = Parameters<IpcMain['handle']>[1];

export interface FakeFrame {
  url: string;
  origin: string;
  parent: FakeFrame | null;
  top: FakeFrame;
  processId: number;
  routingId: number;
}

export const PAGE_ORIGIN = 'app://workbench';

let lastId = 0;

/** 工作台页面的一个框架。给了 parent 就是子框架 */
export function pageFrame(parent: FakeFrame | null = null): FakeFrame {
  const id = ++lastId;
  const frame = { url: `${PAGE_ORIGIN}/index.html`, origin: PAGE_ORIGIN, parent };
  const identified = Object.assign(frame, { processId: 1, routingId: id });
  return Object.assign(identified, { top: parent ?? (identified as FakeFrame) });
}

export function fakeContents() {
  return { id: ++lastId, mainFrame: pageFrame(), isDestroyed: () => false };
}

export function fakeIpc() {
  const channels = new Map<string, InvokeHandler>();
  const owner = fakeContents();
  return {
    channels,
    owner: owner as unknown as WebContents,
    mainFrame: owner.mainFrame,
    ipcMain: {
      handle: (channel: string, handler: InvokeHandler) => void channels.set(channel, handler),
    },
    /** 从某个窗口、某个框架发起一次 invoke */
    send: async (sender: unknown, senderFrame: unknown, channel: string, ...args: unknown[]) => {
      const handler = channels.get(channel);
      if (!handler) return `频道 ${channel} 没有登记`;
      return (await handler({ sender, senderFrame } as never, ...args)) as unknown;
    },
  };
}

type Listener = (event: { preventDefault(): void; url: string }, url: string) => void;
type PermissionRequest = (contents: unknown, name: string, done: (ok: boolean) => void) => void;
type PermissionCheck = (contents: unknown, name: string) => boolean;

/** 没有列出来的方法换成什么也不做的函数 */
function tolerant<T extends object>(known: T): T {
  return new Proxy(known, {
    get(object, name, receiver) {
      if (name in object || typeof name !== 'string' || name === 'then') {
        return Reflect.get(object, name, receiver) as unknown;
      }
      return () => undefined;
    },
  });
}

export function fakeWindowClass() {
  const created: BrowserWindowConstructorOptions[] = [];
  const listeners = new Map<string, Listener[]>();
  let openHandler: ((details: { url: string }) => { action: string } | undefined) | undefined;
  let onRequest: PermissionRequest | null = null;
  let onCheck: PermissionCheck | null = null;

  const on = (name: string, listener: Listener) => {
    listeners.set(name, [...(listeners.get(name) ?? []), listener]);
  };
  const webContents = tolerant({
    on,
    addListener: on,
    setWindowOpenHandler: (handler: typeof openHandler) => void (openHandler = handler),
    session: tolerant({
      setPermissionRequestHandler: (handler: PermissionRequest | null) =>
        void (onRequest = handler),
      setPermissionCheckHandler: (handler: PermissionCheck | null) => void (onCheck = handler),
      setProxy: () => Promise.resolve(),
    }),
  });

  class FakeWindow {
    webContents = webContents;
    constructor(options: BrowserWindowConstructorOptions) {
      created.push(options);
      return tolerant(this);
    }
  }

  return {
    BrowserWindow: FakeWindow as unknown as typeof BrowserWindow,
    created,
    /** 主框架想跳到 url：两个导航事件都会触发，任何一个拦下就跳不走 */
    isNavigationBlocked: (url: string) => {
      const preventDefault = vi.fn();
      for (const name of ['will-frame-navigate', 'will-navigate']) {
        for (const listener of listeners.get(name) ?? []) {
          listener({ preventDefault, url }, url);
        }
      }
      return preventDefault.mock.calls.length > 0;
    },
    /** 没有登记处理函数时，Electron 会放行新窗口 */
    openWindow: (url: string) => (openHandler ? openHandler({ url })?.action : 'allow'),
    /** 没有登记处理函数时，Electron 会批准权限申请 */
    requestPermission: (name: string) => {
      let granted = onRequest === null;
      onRequest?.(webContents, name, (ok) => (granted = ok));
      return granted;
    },
    checkPermission: (name: string) => (onCheck === null ? true : onCheck(webContents, name)),
  };
}
