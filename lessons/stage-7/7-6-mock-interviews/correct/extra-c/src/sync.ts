/** 每晚把客户老系统里的新工单搬进我们的库。 */
import type { Row } from './portal.ts';

export interface Ticket {
  no: number;
  cents: number; // 金额，单位是分
  status: string;
}

export interface Rejected {
  row: Row;
  reason: string;
}

/** 我们自己的库。三个写入各自成功或失败，没有共同的事务。 */
export interface Store {
  /** 断点：上次搬到哪张工单了，从来没搬过是 0。 */
  loadCursor(): Promise<number>;
  saveCursor(no: number): Promise<void>;
  /** 按工单编号写入，同一个编号再写一次就是覆盖。 */
  saveTickets(tickets: Ticket[]): Promise<void>;
  /** 搬不进来的，留给人处理。同一个编号再写一次就是覆盖。 */
  saveRejected(rejected: Rejected[]): Promise<void>;
}

export interface Source {
  url: string;
  login: () => Promise<string>;
}

interface Page {
  rows: Row[];
  more: boolean;
}

export async function syncTickets(source: Source, store: Store): Promise<void> {
  let token = await source.login();

  /** 读一页。令牌失效就换一次，再读同一页；还是登录页就停下，不往后走。 */
  async function readPage(after: number): Promise<Page> {
    const page = await fetchPage(source.url, token, after);
    if (page) return page;
    token = await source.login();
    const again = await fetchPage(source.url, token, after);
    if (again) return again;
    throw new Error(`换过令牌还是登录页，停在工单 ${after} 之后`);
  }

  // region look-back
  const start = await store.loadCursor();
  let cursor = start;
  let more = true;
  while (more) {
    const page = await readPage(cursor);
    const last = page.rows.at(-1);
    if (!last) break; // 今晚没有新工单，也要往下走，去看旧的
    await savePage(page.rows, store);
    // 这一页全部落了库，断点才往前走
    cursor = last.no;
    await store.saveCursor(cursor);
    more = page.more;
  }

  // 旧工单的状态会改，编号不变。把断点前的 50 个编号再读一遍，断点不动
  for (let after = Math.max(0, start - 50); after < start;) {
    const { rows } = await readPage(after);
    const last = rows.at(-1);
    if (!last) break;
    await savePage(rows, store);
    after = last.no;
  }
  // endregion look-back
}

/** 登录页也是 200，只能看正文的类型。是登录页就返回 undefined。 */
async function fetchPage(url: string, token: string, after: number): Promise<Page | undefined> {
  const response = await fetch(`${url}/tickets?after=${after}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`老系统返回 ${response.status}`);
  const type = response.headers.get('content-type') ?? '';
  return type.includes('application/json') ? ((await response.json()) as Page) : undefined;
}

// region rows
async function savePage(rows: Row[], store: Store): Promise<void> {
  const tickets: Ticket[] = [];
  const rejected: Rejected[] = [];
  for (const row of rows) {
    const cents = toCents(row.amount);
    if (cents === undefined) rejected.push({ row, reason: `金额「${row.amount}」认不出来` });
    else tickets.push({ no: row.no, cents, status: row.status });
  }
  await store.saveTickets(tickets);
  if (rejected.length > 0) await store.saveRejected(rejected);
}

/** 「1,280.50」变成 128050。认不出来返回 undefined，不猜。 */
function toCents(amount: string): number | undefined {
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(amount)) return undefined;
  // 19.99 * 100 是 1998.9999…，要取整
  return Math.round(Number(amount.replaceAll(',', '')) * 100);
}
// endregion rows
