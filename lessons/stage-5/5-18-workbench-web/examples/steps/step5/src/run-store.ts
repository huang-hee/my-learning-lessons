import { eventLabel } from './contracts.ts';
import type { AgentEvent, RunRecord, RunView } from './contracts.ts';
import { draftKey } from './platform/draft-key.ts';
import { project } from './projection.ts';

// #region format
/** 改了 RunRecord 的结构就加一，并在 read 里写怎么从旧格式转过来 */
export const FORMAT = 1;
/** 一个会话最多留多少次核对 */
export const MAX_RUNS = 20;

export type Saved = { format: number; runs: RunRecord[] };

export const recordKey = (account: string, sessionId: string) =>
  `workbench:record:${[account, 'run', sessionId].map(encodeURIComponent).join('/')}`;
export const approvalKey = (account: string, runId: string, callId: string) =>
  draftKey(account, 'approval', runId, callId);
// #endregion format

// #region read
/** 浏览器禁止存储时，取 localStorage 这一下就会抛错，所以传名字进来，在 try 里面取 */
function read(area: 'localStorage' | 'sessionStorage', key: string): RunRecord[] | 'newer' {
  try {
    const saved = JSON.parse(window[area].getItem(key) ?? 'null') as Saved | null;
    if (saved && saved.format > FORMAT) return 'newer';
    return (saved?.runs ?? []).filter(isRecord);
  } catch {
    return [];
  }
}

const isText = (value: unknown) => typeof value === 'string';
/** 编号要拼进草稿的键，里面有半个 emoji 时 encodeURIComponent 会抛错。只认 run-engine 起的那种写法 */
const isId = (value: unknown) => typeof value === 'string' && /^[\w-]{1,64}$/.test(value);

/** 留着坏记录，每次打开页面都会坏在它上面。投影不抛错还不够，页面要显示的也得查 */
function isRecord(value: unknown): value is RunRecord {
  const record = value as RunRecord;
  try {
    const { id, question, entries } = record;
    return (
      isId(id) &&
      project(id, entries).status !== 'idle' &&
      isText(question) &&
      question !== '' &&
      // 回放能停在每一步，所以每一步都查
      entries.every(({ event }) => canShow(event, project(id, entries, event.seq)))
    );
  } catch {
    return false;
  }
}

function canShow(event: AgentEvent, { answer, issue, approval, report }: RunView): boolean {
  const texts = [event.at, eventLabel(event), answer, issue];
  for (const args of [approval?.args, report]) if (args) texts.push(args.title, args.body);
  return texts.every(isText) && Date.parse(event.at) > 0 && (!approval || isId(approval.callId));
}

export function loadRuns(account: string, sessionId: string): RunRecord[] {
  const key = recordKey(account, sessionId);
  return (['localStorage', 'sessionStorage'] as const).flatMap((area) => {
    const runs = read(area, key);
    return runs === 'newer' ? [] : runs;
  });
}
// #endregion read

// #region save
/**
 * 等答复的任务只属于这个标签页，存 sessionStorage：别的标签页看见它，会当成中断了。
 * 其余的存 localStorage，关掉再打开还在。
 * 返回有没有存下。存不下时页面照常能用，只是刷新后没有记录。
 */
export function saveRuns(account: string, sessionId: string, runs: readonly RunRecord[]): boolean {
  const key = recordKey(account, sessionId);
  const records = runs.map(({ id, question, entries }) => ({ id, question, entries }));
  const waitingReply = ({ id, entries }: RunRecord) => project(id, entries).status === 'running';
  try {
    const others = read('localStorage', key);
    // 新版应用存的，旧版读不懂，不能盖掉
    if (others === 'newer') return false;
    const settled = new Map(others.map((run) => [run.id, run]));
    for (const run of records) {
      const saved = settled.get(run.id);
      if (!waitingReply(run) && run.entries.length >= (saved?.entries.length ?? 0)) {
        settled.set(run.id, run);
      }
    }
    write(localStorage, key, [...settled.values()].sort(byTime).slice(-MAX_RUNS));
    write(sessionStorage, key, records.filter(waitingReply));
    return true;
  } catch {
    return false;
  }
}

const byTime = (a: RunRecord, b: RunRecord) =>
  (a.entries[0]?.event.at ?? '').localeCompare(b.entries[0]?.event.at ?? '');

function write(storage: Storage, key: string, runs: RunRecord[]) {
  if (runs.length === 0) storage.removeItem(key);
  else storage.setItem(key, JSON.stringify({ format: FORMAT, runs } satisfies Saved));
}
// #endregion save
