// 配置：全部来自环境变量，格式和默认值见规格第 2 节。配错时启动就失败，而不是带着错误配置运行。

export interface Config {
  host: string;
  port: number;
  apiKeys: readonly string[];
  upstreamUrl: string;
  allowedOrigins: readonly string[];
  redisUrl: string | null;
  redisPrefix: string;
  ticketTtlMs: number;
  heartbeatMs: number;
  upstreamIdleMs: number;
  upstreamRetryMs: number;
  upstreamMaxRetries: number;
  upstreamTimeoutMs: number;
  runBufferSize: number;
  maxConnections: number;
  maxSubscriptions: number;
  maxMessagesPerSecond: number;
  maxBufferedBytes: number;
  slowClientTimeoutMs: number;
  closeTimeoutMs: number;
  presenceTtlMs: number;
}

export class ConfigError extends Error {}

/** Node 定时器能接受的最大值；超过它的值会被当成 1 毫秒 */
const MAX_INT = 2_147_483_647;
const MAX_PORT = 65_535;

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

function integer(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  { allowZero = false, max = MAX_INT } = {},
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const min = allowZero ? 0 : 1;
  if (!/^\d+$/.test(raw.trim()) || Number(raw) < min || Number(raw) > max) {
    throw new ConfigError(`环境变量 ${name}=${raw} 不合法：应为 ${min}～${max} 之间的十进制整数`);
  }
  return Number(raw);
}

/** 空字符串按没设处理：HOST 是空字符串时 Node 会监听所有网卡 */
function text(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? fallback : value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiKeys = list(env['API_KEYS']);
  if (apiKeys.length === 0) {
    throw new ConfigError('环境变量 API_KEYS 不能为空：写上与 Agent 服务相同的密钥，逗号分隔');
  }
  const upstreamUrl = text(env, 'UPSTREAM_URL', 'http://127.0.0.1:4020').replace(/\/+$/, '');
  if (!['http:', 'https:'].includes(URL.parse(upstreamUrl)?.protocol ?? '')) {
    throw new ConfigError(`环境变量 UPSTREAM_URL=${upstreamUrl} 不是合法的 HTTP(S) 地址`);
  }
  const redisUrl = env['REDIS_URL']?.trim();
  return {
    host: text(env, 'HOST', '127.0.0.1'),
    port: integer(env, 'PORT', 4030, { max: MAX_PORT }),
    apiKeys,
    upstreamUrl,
    allowedOrigins: list(env['ALLOWED_ORIGINS']),
    redisUrl: redisUrl === undefined || redisUrl === '' ? null : redisUrl,
    redisPrefix: env['REDIS_PREFIX'] ?? 'gw:',
    ticketTtlMs: integer(env, 'TICKET_TTL_MS', 30_000),
    heartbeatMs: integer(env, 'HEARTBEAT_MS', 15_000),
    upstreamIdleMs: integer(env, 'UPSTREAM_IDLE_MS', 5_000, { allowZero: true }),
    upstreamRetryMs: integer(env, 'UPSTREAM_RETRY_MS', 500),
    upstreamMaxRetries: integer(env, 'UPSTREAM_MAX_RETRIES', 5),
    upstreamTimeoutMs: integer(env, 'UPSTREAM_TIMEOUT_MS', 10_000),
    runBufferSize: integer(env, 'RUN_BUFFER_SIZE', 1_000),
    maxConnections: integer(env, 'MAX_CONNECTIONS', 1_000),
    maxSubscriptions: integer(env, 'MAX_SUBSCRIPTIONS', 100),
    maxMessagesPerSecond: integer(env, 'MAX_MESSAGES_PER_SECOND', 200),
    maxBufferedBytes: integer(env, 'MAX_BUFFERED_BYTES', 1_048_576),
    slowClientTimeoutMs: integer(env, 'SLOW_CLIENT_TIMEOUT_MS', 10_000),
    closeTimeoutMs: integer(env, 'CLOSE_TIMEOUT_MS', 5_000),
    presenceTtlMs: integer(env, 'PRESENCE_TTL_MS', 30_000),
  };
}
