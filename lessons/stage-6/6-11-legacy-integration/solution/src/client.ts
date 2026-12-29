import { decodeBody } from './rows.ts';
import { LegacyError, realClock, type Clock, type LegacyClient, type LegacyPage } from './types.ts';

export interface LegacyClientOptions {
  origin: string;
  user: string;
  password: string;
  /** 一次请求（含读完正文）最多等多久，默认 5 秒 */
  timeoutMs?: number;
  clock?: Clock;
}

const MAX_ATTEMPTS = 4;

// #region limiter
/** 对方规定每秒最多 2 次。网络有快有慢，发出时隔了 1 秒，到达时可能不到，所以多留 100 毫秒 */
const MAX_PER_WINDOW = 2;
const WINDOW_MS = 1100;

/** 返回的函数等到可以发下一个请求时才结束 */
function createLimiter(clock: Clock): () => Promise<void> {
  const sent: number[] = [];
  return async () => {
    for (;;) {
      const now = clock.now();
      while (sent[0] !== undefined && sent[0] + WINDOW_MS <= now) sent.shift();
      const oldest = sent[0];
      if (oldest === undefined || sent.length < MAX_PER_WINDOW) {
        sent.push(now);
        return;
      }
      await clock.sleep(oldest + WINDOW_MS - now);
    }
  };
}
// #endregion limiter

// #region parse-page
/** 第一行是「业务码|总行数|页码」，后面每行一条数据 */
function parsePage(body: string, page: number): LegacyPage {
  const [head = '', ...lines] = body.split(/\r?\n/);
  const match = /^0000\|(\d+)\|(\d+)$/.exec(head);
  if (!match || Number(match[2]) !== page) {
    throw new LegacyError('protocol', `第 ${page} 页的响应看不懂：${head.slice(0, 40)}`);
  }
  return { total: Number(match[1]), lines: lines.filter((line) => line !== '') };
}
// #endregion parse-page

export function createLegacyClient(options: LegacyClientOptions): LegacyClient {
  const { origin, user, password, timeoutMs = 5000, clock = realClock } = options;
  const waitTurn = createLimiter(clock);
  let sessionId: string | undefined;

  // #region send
  /** 发一次请求。抛出的普通错误都可以重试，LegacyError 不可以 */
  async function send(path: string, init?: RequestInit): Promise<string> {
    await waitTurn();
    const signal = AbortSignal.timeout(timeoutMs);
    const response = await fetch(new URL(path, origin), { ...init, signal });
    const body = decodeBody(await response.arrayBuffer());
    if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
    if (init?.redirect === 'manual' && response.status >= 300 && response.status < 400) {
      throw new LegacyError('auth', `登录被转到别的地址，没有跟过去：HTTP ${response.status}`);
    }
    if (!response.ok) {
      // 地址里带着会话号，错误会进日志，所以只写路径
      const { pathname } = new URL(path, origin);
      throw new LegacyError('protocol', `HTTP ${response.status}：${pathname}`);
    }
    if (body.startsWith('E429')) throw new Error('对方说访问过于频繁');
    return body;
  }

  async function sendWithRetry(path: string, init?: RequestInit): Promise<string> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await send(path, init);
      } catch (error) {
        if (error instanceof LegacyError) throw error;
        if (attempt === MAX_ATTEMPTS) {
          throw new LegacyError('unavailable', `试了 ${attempt} 次都没有成功`, { cause: error });
        }
        // 1 秒、2 秒、4 秒
        await clock.sleep(1000 * 2 ** (attempt - 1));
      }
    }
  }
  // #endregion send

  // #region login
  async function login(): Promise<string> {
    const body = await sendWithRetry('/zsbz/login.do', {
      method: 'POST',
      body: new URLSearchParams({ yh: user, mm: password }),
      // 默认会跟着走，遇到 307 就把账号密码再发给新地址
      redirect: 'manual',
    });
    const [code, sid] = body.trim().split('|');
    if (code !== '0000' || !sid) throw new LegacyError('auth', `登录被拒绝：${code}`);
    return sid;
  }
  // #endregion login

  return {
    // #region fetch-page
    async fetchPage(page) {
      for (let retried = false; ; retried = true) {
        sessionId ??= await login();
        const body = await sendWithRetry(`/zsbz/export.do?sid=${sessionId}&p=${page}`);
        // 会话失效时状态码也是 200，正文是登录页
        if (!body.trimStart().startsWith('<')) return parsePage(body, page);
        sessionId = undefined;
        if (retried) throw new LegacyError('auth', '刚登录完又被要求登录');
      }
    },
    // #endregion fetch-page
  };
}
