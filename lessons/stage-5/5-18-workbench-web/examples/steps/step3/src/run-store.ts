import type { RunRecord } from './contracts.ts';
import { draftKey } from './platform/draft-key.ts';

/** 改了 RunRecord 的结构就加一，并在读取时写怎么从旧格式转过来 */
export const FORMAT = 1;
/** 一个会话最多留多少次核对 */
export const MAX_RUNS = 20;

/** 存下来的样子 */
export type Saved = { format: number; runs: RunRecord[] };

export const recordKey = (account: string, sessionId: string) =>
  `workbench:record:${[account, 'run', sessionId].map(encodeURIComponent).join('/')}`;
export const approvalKey = (account: string, runId: string, callId: string) =>
  draftKey(account, 'approval', runId, callId);

export function loadRuns(account: string, sessionId: string): RunRecord[] {
  void account;
  void sessionId;
  // 读出这个会话的记录。坏掉的跳过，不要抛错。
  return [];
}

/** 返回有没有存下 */
export function saveRuns(account: string, sessionId: string, runs: readonly RunRecord[]): boolean {
  void account;
  void sessionId;
  void runs;
  // 和已经存着的合并后写回去。等答复的任务只属于这个标签页。
  return false;
}
