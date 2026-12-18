import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { COLLECT, KINDS, LIMIT, POLICY, STATUS, type Report } from '../solution/src/events.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_BODY_BYTES = 4096;

// #region receiver-schema
function validReport(value: unknown): value is Report {
  if (typeof value !== 'object' || value === null) return false;
  const { id, name, kind, durationMs } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !UUID.test(id)) return false;
  if (typeof name !== 'string' || !Object.hasOwn(KINDS, name)) return false;
  if (kind !== KINDS[name as keyof typeof KINDS]) return false;
  if (name === 'policy_lookup') {
    return (
      Object.keys(value).length === 4 &&
      typeof durationMs === 'number' &&
      durationMs >= 0 &&
      durationMs <= LIMIT.durationMs &&
      durationMs % 10 === 0
    );
  }
  return Object.keys(value).length === 3;
}
// #endregion receiver-schema

function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  // 超限时退出读取，让接收端仍能返回 413
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      req.resume();
      throw new RangeError();
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

export function createReceiver() {
  let failing = false;
  let requests = 0;
  let accepted = 0;
  let rejected = 0;
  const seen = new Set<string>();
  const recent: Report[] = [];

  // #region receiver-batch
  function acceptBatch(payload: unknown, res: ServerResponse) {
    if (
      !Array.isArray(payload) ||
      !payload.length ||
      payload.length > LIMIT.batch ||
      !payload.every(validReport)
    ) {
      send(res, 400, { error: 'invalid_batch' });
      return;
    }
    for (const event of payload) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
      recent.unshift(event);
      accepted += 1;
      const oldest = seen.values().next().value;
      if (seen.size > 256 && oldest !== undefined) seen.delete(oldest);
      if (recent.length > 40) recent.pop();
    }
    send(res, 200, { accepted });
  }
  // #endregion receiver-batch

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const route = req.url?.split('?')[0];
    if (route === STATUS && req.method === 'GET') {
      send(res, 200, { failing, requests, accepted, rejected, recent });
      return;
    }
    if (route === POLICY && req.method === 'GET') {
      send(res, 200, { kbId: 'travel', docId: 'expense-policy', version: 2, nightlyLimit: 650 });
      return;
    }
    if (req.method !== 'POST' || route === POLICY) {
      send(res, 405, { error: 'method_not_allowed' });
      return;
    }
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
      send(res, 415, { error: 'expected_json' });
      return;
    }
    let payload: unknown;
    try {
      payload = await readJson(req);
    } catch (error) {
      if (!res.destroyed)
        send(res, error instanceof RangeError ? 413 : 400, { error: 'invalid_body' });
      return;
    }

    if (route === STATUS) {
      if (typeof payload === 'boolean') {
        failing = payload;
        send(res, 200, { failing });
      } else send(res, 400, { error: 'expected_boolean' });
      return;
    }

    requests += 1;
    if (failing) {
      rejected += 1;
      send(res, 503, { error: 'receiver_unavailable' });
      return;
    }
    acceptBatch(payload, res);
  }

  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const route = req.url?.split('?')[0];
    if (route !== COLLECT && route !== STATUS && route !== POLICY) return next();
    void handle(req, res).catch(() => {
      if (!res.headersSent && !res.destroyed) send(res, 500, { error: 'receiver_error' });
    });
  };
}

export function localReceiver(): Plugin {
  return {
    name: 'lesson-local-monitor-receiver',
    configureServer(server) {
      server.middlewares.use(createReceiver());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createReceiver());
    },
  };
}
