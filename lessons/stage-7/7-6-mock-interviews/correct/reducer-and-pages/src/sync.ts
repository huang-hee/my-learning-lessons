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

class SessionExpired extends Error {}

/** 一张一张地给，令牌的事都在这里处理。 */
async function* ticketsAfter(source: Source, start: number): AsyncGenerator<Row[]> {
  let token = await source.login();
  let renewed = false;
  for (let after = start; ;) {
    try {
      const { rows, more } = await read(source.url, token, after);
      renewed = false;
      if (rows.length > 0) yield rows;
      if (!more) return;
      after = Math.max(...rows.map((row) => row.no));
    } catch (error) {
      if (!(error instanceof SessionExpired) || renewed) throw error;
      token = await source.login();
      renewed = true;
    }
  }
}

async function read(url: string, token: string, after: number): Promise<Page> {
  const response = await fetch(`${url}/tickets?after=${after}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = await response.text();
  if (body.trimStart().startsWith('<')) throw new SessionExpired('老系统要求重新登录');
  return JSON.parse(body) as Page;
}

function parseCents(text: string): number {
  const match = /^(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new RangeError(`看不懂的金额：${text || '空的'}`);
  const yuan = Number((match[1] ?? '').replaceAll(',', ''));
  return yuan * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

export async function syncTickets(source: Source, store: Store): Promise<void> {
  for await (const rows of ticketsAfter(source, await store.loadCursor())) {
    for (const row of rows) {
      try {
        const cents = parseCents(row.amount);
        await store.saveTickets([{ no: row.no, cents, status: row.status }]);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        await store.saveRejected([{ row, reason: error.message }]);
      }
      await store.saveCursor(row.no);
    }
  }
}
