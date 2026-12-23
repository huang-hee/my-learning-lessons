import type { ListSnapshot, Session } from './session-api.ts';

/**
 * 一行上最近一次写入到了哪一步：
 * sending 已经发出；checking 没有等到响应，正在核对；
 * unknown 核对也没有成功，仍然不知道结果；failed 确定没有生效
 */
export type RowStatus = 'sending' | 'checking' | 'unknown' | 'failed';

/** 列表页面要显示的全部内容。手写缓存和 TanStack Query 两种实现都给出它 */
export interface SessionsModel {
  /** 还没有读到过列表时是 null */
  snapshot: ListSnapshot | null;
  /** 已经把写入的目标状态叠加上去的行 */
  rows: readonly Session[];
  refreshing: boolean;
  readError: boolean;
  status: ReadonlyMap<string, RowStatus>;
  refresh: () => void;
  setArchived: (id: string, archived: boolean) => void;
}

/** 两份快照取版本号大的一份，一样大取后来的 */
export function newest(current: ListSnapshot | null | undefined, next: ListSnapshot): ListSnapshot {
  return current && current.revision > next.revision ? current : next;
}
