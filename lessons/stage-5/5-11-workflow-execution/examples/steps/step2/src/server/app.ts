// 把 runs.ts 的函数接成 HTTP 接口。练习里不用改这个文件。
import type { Values } from '../shared/contract.ts';
import { RequestError, type Runs } from './runs.ts';

// #region stream
type Message = { id: number; data: unknown };

/** 一条 SSE 连接：先补发 after 之后的，再有一条发一条，isDone 之后关掉 */
function stream(runs: Runs, id: string, read: (after: number) => Message[], after: number) {
  // 都发完了：204 告诉浏览器不用再重连
  if (runs.isEnded(id) && read(after).length === 0) return new Response(null, { status: 204 });
  const encoder = new TextEncoder();
  let sent = after;
  let stop = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const flush = () => {
        for (const { id: number, data } of read(sent)) {
          sent = number;
          const text = `id: ${number}\ndata: ${JSON.stringify(data)}\n\n`;
          controller.enqueue(encoder.encode(text));
        }
        if (!runs.isEnded(id)) return;
        stop();
        controller.close();
      };
      controller.enqueue(encoder.encode('retry: 1000\n\n')); // 断线以后隔一秒重连
      stop = runs.follow(id, flush);
      flush();
    },
    cancel: () => stop(),
  });
  return new Response(body, {
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
  });
}
// #endregion stream

function readInput(value: unknown): Values {
  const input = (value ?? {}) as { city?: unknown; amount?: unknown };
  if (typeof input.city !== 'string' || input.city.trim() === '')
    throw new RequestError(422, '城市没有填');
  if (typeof input.amount !== 'number' || !(input.amount > 0))
    throw new RequestError(422, '每晚金额要是大于 0 的数字');
  return { city: input.city.trim(), amount: input.amount };
}

/** 从哪一条之后接着发。断线重连时浏览器会带上最后收到的编号 */
function readCursor(request: Request, url: URL): number {
  const text = request.headers.get('last-event-id') ?? url.searchParams.get('after') ?? '0';
  const after = Number(text);
  if (!Number.isInteger(after) || after < 0) throw new RequestError(400, 'after 要是整数');
  return after;
}

// #region routes
async function route(runs: Runs, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const [, , kind, id = '', action, nodeId = ''] = url.pathname.split('/').map(decodeURIComponent);
  const path = `${request.method} ${kind} ${action ?? ''}`.trim();
  switch (path) {
    case 'GET flows versions':
      return Response.json(nodeId ? runs.version(id, Number(nodeId)) : runs.latest(id));
    case 'POST flows versions':
      return Response.json(runs.publish(id, await request.text()), { status: 201 });
    case 'GET flows runs':
      return Response.json(runs.list(id));
    case 'POST flows runs': {
      const body = (await request.json()) as { version?: unknown; input?: unknown };
      const run = runs.start(id, Number(body.version), readInput(body.input));
      return Response.json(run, { status: 201 });
    }
    case 'GET runs':
      return Response.json(runs.get(id));
    case 'POST runs cancel':
      return Response.json(runs.cancel(id));
    case 'POST runs retry':
      return Response.json(runs.retry(id), { status: 201 });
    case 'GET runs events': {
      const read = (after: number) =>
        runs.eventsAfter(id, after).map((event) => ({ id: event.seq, data: event }));
      return stream(runs, id, read, readCursor(request, url));
    }
    case 'GET runs log': {
      const read = (after: number) =>
        runs.logAfter(id, nodeId, after).map((line) => ({ id: line.id, data: line }));
      return stream(runs, id, read, readCursor(request, url));
    }
    default:
      throw new RequestError(404, '没有这个接口');
  }
}
// #endregion routes

export function createApp(runs: Runs) {
  return async (request: Request): Promise<Response> => {
    try {
      return await route(runs, request);
    } catch (error) {
      if (error instanceof RequestError) {
        const { status, message, problems } = error;
        return Response.json({ message, problems }, { status });
      }
      if (error instanceof SyntaxError)
        return Response.json({ message: '请求的内容不是 JSON', problems: [] }, { status: 400 });
      console.error(error);
      return Response.json({ message: '服务端出错，详情见日志', problems: [] }, { status: 500 });
    }
  };
}
