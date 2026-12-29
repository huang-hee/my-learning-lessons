/** 每晚把客户老系统里的新工单搬进我们的库。 */
// region sleep
import { setTimeout as sleep } from 'node:timers/promises';
// endregion sleep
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

  let cursor = await store.loadCursor();
  let more = true;
  while (more) {
    const page = await readPage(cursor);
    const last = page.rows.at(-1);
    if (!last) return;
    await savePage(page.rows, store);
    // 这一页全部落了库，断点才往前走
    cursor = last.no;
    await store.saveCursor(cursor);
    more = page.more;
  }
}

// region fetch-page
/** 登录页也是 200，只能看正文的类型。是登录页就返回 undefined。 */
async function fetchPage(url: string, token: string, after: number): Promise<Page | undefined> {
  const response = await ask(`${url}/tickets?after=${after}`, token);
  if (!response.ok) throw new Error(`老系统返回 ${response.status}`);
  const type = response.headers.get('content-type') ?? '';
  return type.includes('application/json') ? ((await response.json()) as Page) : undefined;
}
// endregion fetch-page

// region limit
/** 发一个请求。老系统说太快了，就照它给的秒数等一等再发，最多等 5 次。 */
async function ask(url: string, token: string): Promise<Response> {
  for (let waited = 0; ; waited += 1) {
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    if (response.status !== 429 || waited === 5) return response;
    const seconds = Number(response.headers.get('retry-after'));
    await sleep((seconds > 0 ? seconds : 60) * 1000); // 没写等多久，就等一分钟
  }
}
// endregion limit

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
