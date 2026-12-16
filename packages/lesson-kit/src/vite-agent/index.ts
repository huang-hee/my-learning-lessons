import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  request,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * Vite 插件：开发服务器启动时一并启动 projects/agent-core/node 作为后端，
 * 把页面的 /v1/* 转发过去并补上 Authorization（密钥只留在开发服务器这一侧），事件流边收边转、不缓冲。
 * 只转发同源页面发来的请求，别的网站的页面借浏览器调不到这个带着密钥的入口。
 * 后端用临时数据文件和随机端口，连 LLM_BASE_URL 指定的模型服务（默认本地的模拟模型）；
 * Vite 退出时后端一定结束、临时数据一定删除，Ctrl+C 和强制结束也一样。
 */

export interface AgentBackendOptions {
  /** 后端认的密钥，转发时自动带上；默认 demo-key */
  apiKey?: string;
  /** Agent 服务的目录，默认仓库里的 projects/agent-core/node */
  serviceDir?: string;
  /** 模型服务地址，默认取环境变量 LLM_BASE_URL，没有时用 http://127.0.0.1:4010/v1 */
  llmBaseUrl?: string;
  /** 额外传给后端的环境变量，如较短的 HEARTBEAT_MS */
  env?: Record<string, string>;
  /** 等后端就绪的最长时间，默认 15 秒 */
  startupTimeoutMs?: number;
  /** 后端在运行中意外退出时调用，默认打印到终端 */
  onUnexpectedExit?: (message: string) => void;
}

export interface AgentBackend {
  /** 后端地址，如 http://127.0.0.1:52345 */
  url: string;
  apiKey: string;
  /** 后端服务进程的进程号 */
  servicePid: number;
  /** 结束后端（临时数据目录随之删除）；可以重复调用 */
  stop(): Promise<void>;
}

// 不写成 new URL('…', import.meta.url)：这个文件可能被 Vite 打包进配置，那种写法会被当成静态资源地址改写
const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SERVICE_DIR = join(HERE, '../../../../projects/agent-core/node');
const SUPERVISOR = join(HERE, 'supervisor.ts');
const DEFAULT_LLM_BASE_URL = 'http://127.0.0.1:4010/v1';
/** 关掉标准输入后，等看护进程自己收尾的最长时间（服务按规格 5 秒内退出） */
const STOP_GRACE_MS = 8000;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** 启动后端并等它就绪。插件内部用它，判题测试也可以直接用。 */
export async function startAgentBackend(options: AgentBackendOptions = {}): Promise<AgentBackend> {
  try {
    return await launch(options);
  } catch (error) {
    // 空闲端口在查到和服务监听之间被别的程序抢走时，换一个端口再试一次
    if (error instanceof PortTakenError) return launch(options);
    throw error;
  }
}

class PortTakenError extends Error {}

async function launch(options: AgentBackendOptions): Promise<AgentBackend> {
  const apiKey = options.apiKey ?? 'demo-key';
  const port = await freePort();
  const supervisor: ChildProcessWithoutNullStreams = spawn(
    process.execPath,
    [SUPERVISOR, options.serviceDir ?? DEFAULT_SERVICE_DIR],
    {
      env: {
        ...process.env,
        ...options.env,
        HOST: '127.0.0.1',
        PORT: String(port),
        API_KEYS: apiKey,
        LLM_BASE_URL: options.llmBaseUrl ?? process.env['LLM_BASE_URL'] ?? DEFAULT_LLM_BASE_URL,
      },
      // 标准输入是一根管道：关掉它（包括本进程退出、被强制结束时由操作系统关掉），看护进程就结束服务、删掉临时数据
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );

  let output = '';
  const collect = (chunk: Buffer) => {
    output = (output + chunk.toString('utf8')).slice(-8000);
  };
  supervisor.stdout.on('data', collect);
  supervisor.stderr.on('data', collect);
  const exited = new Promise<number | null>((resolve) => supervisor.once('exit', resolve));

  const url = `http://127.0.0.1:${port}`;
  let stopping = false;
  let stopped: Promise<void> | undefined;
  const stop = () => {
    stopping = true;
    stopped ??= (async () => {
      if (supervisor.exitCode !== null || supervisor.signalCode !== null) return;
      supervisor.stdin.end();
      const timer = setTimeout(() => supervisor.kill('SIGKILL'), STOP_GRACE_MS);
      await exited;
      clearTimeout(timer);
    })();
    return stopped;
  };

  try {
    await waitUntilReady(url, supervisor, options.startupTimeoutMs ?? 15_000);
  } catch (error) {
    await stop();
    // Node 参考实现报「端口 N 已被占用」，其他实现多半带 EADDRINUSE
    if (/EADDRINUSE|已被占用/.test(output)) throw new PortTakenError(output);
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Agent 服务没能启动：${reason}\n服务输出：\n${output.trim()}`, {
      cause: error,
    });
  }

  // 就绪之后意外退出：在终端说明原因并带上最后的输出，否则页面只会看到 502
  void exited.then((code) => {
    if (stopping) return;
    const message = `Agent 服务意外退出（退出码 ${code ?? '无'}），页面的 /v1/* 请求会失败。服务最后的输出：\n${tail(output)}`;
    (options.onUnexpectedExit ?? ((text: string) => console.error(text)))(message);
  });

  const servicePid = Number(/service-pid:(\d+)/.exec(output)?.[1] ?? NaN);
  return { url, apiKey, servicePid, stop };
}

function tail(text: string, lines = 20): string {
  return text.trim().split('\n').slice(-lines).join('\n');
}

async function waitUntilReady(
  url: string,
  child: ChildProcessWithoutNullStreams,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('进程在就绪前退出');
    try {
      const response = await fetch(`${url}/healthz`);
      if (response.ok) return;
    } catch {
      // 还没开始监听
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`${timeoutMs / 1000} 秒内没有就绪`);
}

/**
 * 只放行同源的请求：带了 Origin 时它必须就是这个开发服务器自己；浏览器标明跨站的也拒绝。
 * 没有 Origin 的（同源的 GET、命令行工具）放行。
 */
function isSameOrigin(req: IncomingMessage): boolean {
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/** 后端的跨域响应头对页面没有意义，也不该让别的来源借它读到响应 */
function withoutCors(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => !name.toLowerCase().startsWith('access-control-')),
  );
}

function sendError(res: ServerResponse, status: number, code: string, message: string): void {
  // Vite 自己的跨域处理可能已经加了 Access-Control-* 头；拒绝的响应也不让别的来源读到
  for (const name of res.getHeaderNames()) {
    if (name.startsWith('access-control-')) res.removeHeader(name);
  }
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { code, message } }));
}

/** 把一个请求转发给后端，补上密钥；响应边收边转，事件流不会被攒着 */
function forward(backend: AgentBackend, req: IncomingMessage, res: ServerResponse): void {
  const target = new URL(req.url ?? '/', backend.url);
  const headers = { ...req.headers, host: target.host, authorization: `Bearer ${backend.apiKey}` };
  delete headers.origin;
  const upstream = request(target, { method: req.method, headers }, (response) => {
    // Vite 自己的跨域处理可能已经在 res 上加了 Access-Control-* 头，一并去掉
    for (const name of res.getHeaderNames()) {
      if (name.startsWith('access-control-')) res.removeHeader(name);
    }
    res.writeHead(response.statusCode ?? 502, withoutCors(response.headers));
    // 先把响应头发出去，浏览器立刻能开始读事件流
    res.flushHeaders();
    response.pipe(res);
  });
  upstream.on('error', (error) => {
    if (res.headersSent) res.destroy();
    else sendError(res, 502, 'internal_error', `连不上 Agent 服务：${error.message}`);
  });
  // 页面断开（停止生成、关掉页面）时，连同发给后端的请求一起断开
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

/** 插件对外的 api：拿到已经启动的后端（测试里用来确认进程状态） */
export interface AgentBackendApi {
  backend(): Promise<AgentBackend> | undefined;
}

export function agentBackend(options: AgentBackendOptions = {}): Plugin<AgentBackendApi> {
  let backend: Promise<AgentBackend> | undefined;
  return {
    name: 'mll-agent-backend',
    apply: 'serve',
    api: { backend: () => backend },
    configureServer(server) {
      backend = startAgentBackend({
        onUnexpectedExit: (message) => server.config.logger.error(message),
        ...options,
      });
      backend.catch((error: unknown) => {
        server.config.logger.error(error instanceof Error ? error.message : String(error));
      });
      server.httpServer?.once('close', () => {
        void backend?.then((started) => started.stop()).catch(() => {});
      });
      server.middlewares.use((req, res, next) => {
        if (!(req.url ?? '').startsWith('/v1/')) {
          next();
          return;
        }
        if (!isSameOrigin(req)) {
          sendError(res, 403, 'forbidden', '只接受这个开发服务器自己页面发来的请求');
          return;
        }
        backend!.then(
          (started) => forward(started, req, res),
          (error: unknown) =>
            sendError(
              res,
              502,
              'internal_error',
              error instanceof Error ? error.message : String(error),
            ),
        );
      });
      return undefined;
    },
  };
}
