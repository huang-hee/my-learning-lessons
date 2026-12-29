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

/** 第一行是「业务码|总行数|页码」，后面每行一条数据 */
function parsePage(body: string, page: number): LegacyPage {
  const [head = '', ...lines] = body.split(/\r?\n/);
  const match = /^0000\|(\d+)\|(\d+)$/.exec(head);
  if (!match || Number(match[2]) !== page) {
    throw new LegacyError('protocol', `第 ${page} 页的响应看不懂：${head.slice(0, 40)}`);
  }
  return { total: Number(match[1]), lines: lines.filter((line) => line !== '') };
}

export function createLegacyClient(options: LegacyClientOptions): LegacyClient {
  const { origin, user, password, timeoutMs = 5000, clock = realClock } = options;
  void [origin, user, password, timeoutMs, clock, MAX_ATTEMPTS, decodeBody, parsePage];

  return {
    fetchPage(page) {
      return Promise.reject(new Error(`还没有写取第 ${page} 页的代码`));
    },
  };
}
