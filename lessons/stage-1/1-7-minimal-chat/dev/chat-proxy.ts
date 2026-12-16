import { once } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

/** 对话历史的上限：示例用不到这么多，主要防止误发的超大请求占满内存 */
const MAX_BODY_BYTES = 1024 * 1024;

export interface ChatProxyOptions {
  /** 兼容 OpenAI Chat Completions 的服务地址，默认是本地的模拟模型 */
  baseUrl: string;
  /** 真实模型的密钥只留在开发服务器这一侧，不发给浏览器 */
  apiKey: string | undefined;
  model: string;
  /** 模型服务连续这么久没有发来任何数据，就判为超时 */
  idleTimeoutMs: number;
  /** baseUrl 是不是课程命令启动的模拟模型：连不上时据此给出不同的提示 */
  mockLlm: boolean;
}

// region chat-proxy
/**
 * 开发服务器上的 /api/chat：浏览器只发对话历史，这里补上模型名和密钥，
 * 把请求转给模型服务，再把流式响应原样转回浏览器。
 */
export function chatProxy(options: ChatProxyOptions): Plugin {
  return {
    name: 'lesson-chat-proxy',
    configureServer(server) {
      server.middlewares.use('/api/chat', (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        void forward(req, res, options);
      });
    },
  };
}

async function forward(req: IncomingMessage, res: ServerResponse, options: ChatProxyOptions) {
  const upstream = new AbortController();
  // 浏览器中断请求（停止生成、关掉页面）时，连同发给模型的请求一起中断，不再白白生成
  res.on('close', () => {
    if (!res.writableFinished) upstream.abort();
  });

  let messages: unknown;
  try {
    ({ messages } = JSON.parse(await readBody(req)) as { messages: unknown });
  } catch (error) {
    if (error instanceof BodyTooLargeError) sendJsonError(res, 413, '对话内容超过 1 MB');
    else sendJsonError(res, 400, '请求体应为 JSON：{ "messages": [...] }');
    return;
  }

  // 模型服务连续一段时间没发来数据就中断它（每收到一片重新计时），否则页面会一直等下去
  const idle = watchIdle(options.idleTimeoutMs, () => upstream.abort());
  try {
    const response = await fetch(`${options.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.apiKey ?? 'mock'}`,
      },
      body: JSON.stringify({ model: options.model, stream: true, messages }),
      signal: upstream.signal,
    });

    res.statusCode = response.status;
    res.setHeader('Content-Type', response.headers.get('content-type') ?? 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    if (response.body === null) {
      res.end();
      return;
    }
    // 收到一片就转发一片，不攒到最后；浏览器读得慢时先等缓冲区腾出来，再读下一片
    for await (const chunk of response.body) {
      idle.reset();
      if (!res.write(chunk)) await once(res, 'drain', { signal: upstream.signal });
    }
    res.end();
  } catch (error) {
    if (upstream.signal.aborted && !idle.fired) return; // 浏览器自己中断的
    if (res.headersSent) {
      // 已经开始转发：中途断流和超时都只能直接断开连接，页面会按「回复没有正常结束」处理
      res.destroy();
      return;
    }
    if (idle.fired) {
      sendJsonError(
        res,
        504,
        `模型服务 ${options.idleTimeoutMs / 1000} 秒没有返回数据，请稍后重试`,
      );
    } else {
      sendJsonError(res, 502, describeUpstreamError(error, options));
    }
  } finally {
    idle.stop();
  }
}
// endregion chat-proxy

/** 每次 reset 重新计时，到时间没有 reset 就调用 onIdle。 */
function watchIdle(ms: number, onIdle: () => void) {
  let timer: NodeJS.Timeout | undefined;
  const watch = {
    fired: false,
    reset() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        watch.fired = true;
        onIdle();
      }, ms);
    },
    stop: () => clearTimeout(timer),
  };
  watch.reset();
  return watch;
}

/** 默认的模拟模型地址：没设置 LLM_BASE_URL、也不是 pnpm lesson demo 启动时用它 */
export const MOCK_LLM_BASE_URL = 'http://127.0.0.1:4010/v1';

/**
 * 连的是不是模拟模型：pnpm lesson demo 启动模拟模型时会设 LESSON_MOCK_LLM=1（端口可能换过）；
 * 没设 LLM_BASE_URL 时用的是默认的模拟模型地址。使用者自己设了 LLM_BASE_URL 时是真实模型。
 */
export function usesMockLlm(env: NodeJS.ProcessEnv): boolean {
  return env['LESSON_MOCK_LLM'] === '1' || env['LLM_BASE_URL'] === undefined;
}

function describeUpstreamError(
  error: unknown,
  { baseUrl, mockLlm }: Pick<ChatProxyOptions, 'baseUrl' | 'mockLlm'>,
): string {
  // fetch 失败时只说 fetch failed，真正的原因（如 ECONNREFUSED、ENOTFOUND）在 cause 里
  const cause = error instanceof Error ? (error.cause as Error & { code?: string }) : undefined;
  const reason =
    cause?.code ?? cause?.message ?? (error instanceof Error ? error.message : String(error));
  const hint = mockLlm
    ? '用 pnpm lesson demo 1.7 运行示例会自动启动模拟模型'
    : '检查 LLM_BASE_URL 是否正确，或去掉它切回模拟模型';
  return `连不上模型服务 ${baseUrl}（${reason}）。${hint}。`;
}

/** 环境变量 LLM_TIMEOUT_MS 转成毫秒：不是正数、超出定时器上限时用默认的 30 秒。 */
export function idleTimeoutFrom(value: string | undefined): number {
  const ms = Number(value);
  return Number.isFinite(ms) && ms > 0 && ms <= 2 ** 31 - 1 ? ms : 30_000;
}

function sendJsonError(res: ServerResponse, status: number, message: string) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: { message } }));
}

class BodyTooLargeError extends Error {}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        // 不再收集，但把剩下的读完丢掉，连接还要用来回复 413
        req.removeAllListeners('data');
        req.resume();
        reject(new BodyTooLargeError());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
