/**
 * 客户的老工单系统，在本机起一个 HTTP 服务来扮演。这个文件不用改。
 *
 * 客户给的接口说明只有这几行：
 *   GET /tickets?page=1        最新的在前，每页 3 条
 *   GET /tickets?after=1002    编号比 1002 大的，从小到大，每页 3 条
 *   两种都返回 { rows: [{ no, amount, status }], more }，more 表示后面还有
 *   请求头 Authorization: Bearer <令牌>。令牌用 login() 换，过一段时间会失效
 * 下面的 limit 和 update() 平时用不到，B、C 套的额外要求才打开。
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Row {
  no: number;
  amount: string;
  status: string;
}

const LOGIN_PAGE = '<!doctype html><title>请登录</title><form>用户名、密码</form>';

export class Portal {
  /** 收到过的请求，过期的记成「登录页」。 */
  readonly requests: string[] = [];
  /** 每答完一个请求调用一次，用来在翻页途中做点别的。 */
  afterReply: () => void = () => undefined;
  logins = 0;
  /** 限流：每个时间窗最多答复几个请求，超出的回 429 和 Retry-After（秒）。不设就不限。 */
  limit: { requests: number; windowMs: number } | undefined;
  private window = { opened: 0, used: 0 };
  private readonly rows: Row[];
  private token = '';
  private readonly server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const wait = this.waitMs();
    if (wait > 0) {
      this.requests.push(`${url.search} 429`);
      response.writeHead(429, { 'retry-after': String(Math.ceil(wait / 1000)) }).end();
    } else if (this.token === '' || request.headers.authorization !== `Bearer ${this.token}`) {
      this.requests.push(`${url.search} 登录页`);
      // 老系统的习惯：没登录也回 200，正文是登录页
      response.setHeader('content-type', 'text/html; charset=utf-8').end(LOGIN_PAGE);
    } else {
      this.requests.push(url.search);
      const body = JSON.stringify(this.page(url.searchParams));
      response.setHeader('content-type', 'application/json').end(body);
    }
    this.afterReply();
  });

  constructor(rows: Row[]) {
    this.rows = rows;
  }

  /** 只监听本机，端口由系统分配。返回地址。 */
  async start(): Promise<string> {
    await new Promise<void>((ready) => this.server.listen(0, '127.0.0.1', ready));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((closed) => this.server.close(closed));
  }

  /** 换一个新令牌，旧的马上失效。 */
  login = (): Promise<string> => {
    this.logins += 1;
    this.token = `token-${this.logins}`;
    return Promise.resolve(this.token);
  };

  /** 让现在的令牌失效。 */
  expire(): void {
    this.token = '';
  }

  /** 客户那边新开了一张工单。 */
  add(row: Row): void {
    this.rows.push(row);
  }

  /** 客户那边改了一张旧工单，编号不变。 */
  update(no: number, change: Partial<Omit<Row, 'no'>>): void {
    const index = this.rows.findIndex((row) => row.no === no);
    const row = this.rows[index];
    if (row) this.rows[index] = { ...row, ...change };
  }

  /** 这个时间窗的次数用完了，还要等多少毫秒。没用完返回 0。 */
  private waitMs(): number {
    if (!this.limit) return 0;
    const now = performance.now();
    if (now - this.window.opened >= this.limit.windowMs) this.window = { opened: now, used: 0 };
    this.window.used += 1;
    return this.window.used > this.limit.requests
      ? this.window.opened + this.limit.windowMs - now
      : 0;
  }

  private page(query: URLSearchParams): { rows: Row[]; more: boolean } {
    const size = 3;
    const ascending = this.rows.toSorted((a, b) => a.no - b.no);
    if (query.has('after')) {
      const rest = ascending.filter((row) => row.no > Number(query.get('after')));
      return { rows: rest.slice(0, size), more: rest.length > size };
    }
    const from = (Number(query.get('page') ?? 1) - 1) * size;
    const newest = ascending.reverse();
    return { rows: newest.slice(from, from + size), more: newest.length > from + size };
  }
}
