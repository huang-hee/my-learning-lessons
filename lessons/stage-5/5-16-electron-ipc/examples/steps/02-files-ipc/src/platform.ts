export type Failure = { ok: false; code: string };
export type Result<T extends object = object> = ({ ok: true } & T) | Failure;
export type Folder = { folderId: string; name: string };

/** 桌面版的本机能力。只认识文件夹和相对路径，不知道里面存的是制度还是笔记 */
export interface Platform {
  pickFolder(): Promise<Result<{ folder: Folder }>>;
  forgetFolder(folderId: string): Promise<Result>;
  readText(folderId: string, path: string): Promise<Result<{ text: string }>>;
  writeText(folderId: string, path: string, text: string): Promise<Result>;
  /** 用户在系统菜单里撤销授权时通知页面，返回取消订阅的函数 */
  onFoldersRevoked(listener: () => void): () => void;
}

declare global {
  interface Window {
    platform?: Platform;
  }
}

/** 通信本身出错（主进程抛异常、频道没登记）时 invoke 会拒绝，统一变成错误码 */
export async function settle<T extends object>(request: Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await request;
  } catch {
    return { ok: false, code: 'IPC_FAILED' };
  }
}
