import { parseEvent, type PolicyEvent } from './event.ts';
import { isFresh } from './freshness.ts';
import { processOnce } from './process-once.ts';
import { verifySignature } from './signature.ts';

export type ReceiverOptions = {
  secret: Buffer;
  now: () => number;
  apply: (event: PolicyEvent) => Promise<void>;
};

export type DeliveryHeaders = {
  timestamp?: string | string[] | undefined;
  signature?: string | string[] | undefined;
};

export type Reply = {
  status: 200 | 400 | 401 | 503;
  outcome: 'applied' | 'duplicate' | 'bad_event' | 'unauthorized' | 'retry';
};

export type Receiver = (rawBody: Buffer, headers: DeliveryHeaders) => Promise<Reply>;

// #region receiver
export function createReceiver({ secret, now, apply }: ReceiverOptions): Receiver {
  const process = processOnce(apply);
  return async (rawBody, { timestamp, signature }) => {
    if (!verifySignature(rawBody, timestamp, signature, secret) || !isFresh(timestamp, now())) {
      return { status: 401, outcome: 'unauthorized' };
    }
    const event = parseEvent(rawBody);
    if (!event) {
      return { status: 400, outcome: 'bad_event' };
    }
    try {
      return { status: 200, outcome: await process(event) };
    } catch {
      return { status: 503, outcome: 'retry' };
    }
  };
}
// #endregion receiver
