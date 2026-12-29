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
  const token = await source.login();
  const done = await store.loadCursor();
  for (let page = 1; ; page += 1) {
    const { rows, more } = await fetchPage(source.url, token, page);
    const fresh = rows.filter((row) => row.no > done);
    if (page === 1 && rows[0]) await store.saveCursor(rows[0].no);
    await store.saveTickets(fresh.map(toTicket));
    if (!more || fresh.length < rows.length) return;
  }
}

async function fetchPage(url: string, token: string, page: number): Promise<Page> {
  const response = await fetch(`${url}/tickets?page=${page}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`老系统返回 ${response.status}`);
  return response.json().catch(() => ({ rows: [], more: false })) as Promise<Page>;
}

function toTicket(row: Row): Ticket {
  return { no: row.no, cents: Number(row.amount) * 100, status: row.status };
}
