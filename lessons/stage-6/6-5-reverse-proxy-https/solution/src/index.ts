import type { RequestListener, ServerResponse } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

type Pause = (signal: AbortSignal) => Promise<void>;

const first = 'data: 差旅制度 v2\n\n';
const second = 'data: 住宿每晚 650 元，等待人工确认\n\n';
const done = 'data: [DONE]\n\n';

// #region serve-events
async function serveEvents(response: ServerResponse, pause: Pause, signal: AbortSignal) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  response.write(first);
  await pause(signal);
  if (signal.aborted) return;
  response.write(second);
  await pause(signal);
  if (!signal.aborted) response.end(done);
}
// #endregion serve-events

export function makeHandler(
  pause: Pause = (signal) => delay(700, undefined, { signal }),
): RequestListener {
  return (request, response) => {
    if (request.method !== 'GET' || request.url !== '/events') {
      response.writeHead(404).end();
      return;
    }

    const controller = new AbortController();
    response.once('close', () => controller.abort());
    void serveEvents(response, pause, controller.signal).catch(() => {
      if (!controller.signal.aborted) response.destroy();
    });
  };
}
