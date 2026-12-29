import { decodeBody } from './rows.ts';
import { LegacyError, realClock, type Clock, type LegacyClient, type LegacyPage } from './types.ts';

export interface LegacyClientOptions {
  origin: string;
  user: string;
  password: string;
  timeoutMs?: number;
  clock?: Clock;
}

/** 两次请求之间固定隔 600 毫秒，任意一秒里就不会超过 2 次 */
const GAP_MS = 600;
const WAITS = [1000, 3000];

class HttpSession implements LegacyClient {
  readonly #options: Required<LegacyClientOptions>;
  #nextAt = 0;
  #sid = '';

  constructor(options: LegacyClientOptions) {
    this.#options = { timeoutMs: 5000, clock: realClock, ...options };
  }

  async fetchPage(page: number): Promise<LegacyPage> {
    if (!this.#sid) await this.#login();
    let body = await this.#request(this.#pagePath(page));
    if (/^\s*<html/i.test(body)) {
      await this.#login();
      body = await this.#request(this.#pagePath(page));
    }
    const [head = '', ...rest] = body.trimEnd().split('\r\n');
    const [code, total, echoed] = head.split('|');
    if (code !== '0000' || Number(echoed) !== page) {
      throw new LegacyError('protocol', `不是第 ${page} 页的数据`);
    }
    return { total: Number(total), lines: rest };
  }

  #pagePath(page: number) {
    return `/zsbz/export.do?${new URLSearchParams({ sid: this.#sid, p: String(page) }).toString()}`;
  }

  async #login(): Promise<void> {
    const { user, password } = this.#options;
    const form = new URLSearchParams({ yh: user, mm: password });
    const [code, sid] = (await this.#request('/zsbz/login.do', form)).split('|');
    if (code !== '0000') throw new LegacyError('auth', `登录没有成功：${code}`);
    this.#sid = sid ?? '';
  }

  async #request(path: string, form?: URLSearchParams): Promise<string> {
    const { origin, timeoutMs, clock } = this.#options;
    let cause: unknown;
    for (const wait of [0, ...WAITS]) {
      await clock.sleep(wait);
      // 先占下这一格再等，几个请求同时来时各等各的
      const startAt = Math.max(this.#nextAt, clock.now());
      this.#nextAt = startAt + GAP_MS;
      await clock.sleep(startAt - clock.now());
      const giveUp = new AbortController();
      const timer = setTimeout(() => giveUp.abort(), timeoutMs);
      try {
        const response = await fetch(origin + path, {
          method: form ? 'POST' : 'GET',
          body: form,
          // 只有登录带着账号密码，不能跟着重定向发给别处
          redirect: form ? 'manual' : 'follow',
          signal: giveUp.signal,
        });
        const body = decodeBody(await response.arrayBuffer());
        if (form && response.headers.has('location')) return '3xx|登录地址变了';
        if (response.ok && !body.startsWith('E429')) return body;
        cause = new Error(`HTTP ${response.status} ${body.slice(0, 20)}`);
      } catch (error) {
        cause = error;
      } finally {
        clearTimeout(timer);
      }
    }
    throw new LegacyError('unavailable', '老系统暂时连不上', { cause });
  }
}

export function createLegacyClient(options: LegacyClientOptions): LegacyClient {
  return new HttpSession(options);
}
