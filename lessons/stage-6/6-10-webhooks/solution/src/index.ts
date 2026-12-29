import type { DatabaseSync } from 'node:sqlite';
import { parseEvent } from './event.ts';
import { isFresh } from './freshness.ts';
import { accept } from './inbox.ts';
import { verifySignature } from './signature.ts';

// #region receiver-types
export type ReceiverOptions = {
  db: DatabaseSync;
  /** 这个地址只给一个来源用，名字由配置决定，不从请求里读 */
  source: string;
  secrets: Buffer[];
  now: () => number;
  /** 叫醒后台处理，返回的 Promise 到这一批处理完才兑现 */
  wake: () => Promise<void>;
};

export type DeliveryHeaders = {
  timestamp?: string | string[] | undefined;
  signature?: string | string[] | undefined;
};

export type Reply = {
  status: 200 | 202 | 400 | 401 | 503;
  outcome: 'accepted' | 'duplicate' | 'bad_event' | 'unauthorized' | 'retry';
};

export type Receiver = (rawBody: Buffer, headers: DeliveryHeaders) => Reply | Promise<Reply>;
// #endregion receiver-types

// #region receiver
export function createReceiver(options: ReceiverOptions): Receiver {
  const { db, source, secrets, now, wake } = options;
  return (rawBody, { timestamp, signature }) => {
    if (!verifySignature(rawBody, timestamp, signature, secrets) || !isFresh(timestamp, now())) {
      return { status: 401, outcome: 'unauthorized' };
    }
    const event = parseEvent(rawBody);
    if (!event) return { status: 400, outcome: 'bad_event' };

    try {
      const delivery = { source, eventId: event.id, body: rawBody.toString('utf8') };
      if (accept(db, delivery, now()) === 'duplicate') return { status: 200, outcome: 'duplicate' };
    } catch {
      return { status: 503, outcome: 'retry' };
    }
    void wake();
    return { status: 202, outcome: 'accepted' };
  };
}
// #endregion receiver
