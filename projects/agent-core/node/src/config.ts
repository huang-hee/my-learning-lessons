// region 配置
export interface Config {
  host: string;
  port: number;
  apiKeys: string[];
  dbPath: string;
  heartbeatMs: number;
  toolTimeoutMs: number;
  corsOrigins: string[];
  llm: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
  };
}

export class ConfigError extends Error {}

/** 所有配置都来自环境变量，缺少必填项或格式不对时启动失败，而不是带着错误配置运行。 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiKeys = splitList(env.API_KEYS);
  if (apiKeys.length === 0) {
    throw new ConfigError('缺少 API_KEYS：用逗号分隔的密钥列表，如 API_KEYS=dev-key-1,dev-key-2');
  }

  return {
    // 默认只监听本机，不把带密钥的服务暴露到局域网；在容器里运行时设为 0.0.0.0
    host: env.HOST || '127.0.0.1',
    // 0 表示由系统分配空闲端口
    port: readInteger(env, 'PORT', 4020, 0, 65_535),
    apiKeys,
    dbPath: env.DB_PATH || './data/agent-core.db',
    heartbeatMs: readMilliseconds(env, 'HEARTBEAT_MS', 15_000),
    toolTimeoutMs: readMilliseconds(env, 'TOOL_TIMEOUT_MS', 10_000),
    corsOrigins: splitList(env.CORS_ORIGINS),
    llm: {
      baseUrl: readBaseUrl(env, 'LLM_BASE_URL', 'http://127.0.0.1:4010/v1'),
      apiKey: env.LLM_API_KEY ?? '',
      model: env.LLM_MODEL || 'mock',
      timeoutMs: readMilliseconds(env, 'LLM_TIMEOUT_MS', 30_000),
    },
  };
}
// endregion 配置

/** 逗号分隔的列表：每项去掉首尾空白、忽略空项，`a, b,` 和 `a,b` 是一样的。 */
function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

/** 定时器能表示的最大毫秒数（约 24.8 天）；再大 Node 会把它当成 1 毫秒。 */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * 心跳间隔和两个超时：0 没有意义（心跳会不停地写，超时会让每次请求立即超时），
 * 超过定时器的上限又会被当成 1 毫秒，所以限定在 1～2147483647 之间，配错时启动就失败。
 */
function readMilliseconds(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  return readInteger(env, name, fallback, 1, MAX_TIMER_MS);
}

function readInteger(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  // Number() 还接受「+4020」「1e3」「 5 」这些写法，规格只允许数字
  const value = /^[0-9]+$/.test(raw) ? Number(raw) : NaN;
  if (Number.isNaN(value) || value < min || value > max) {
    throw new ConfigError(`${name} 必须是 ${min}～${max} 之间的整数，实际为「${raw}」`);
  }
  return value;
}

/** 地址写错时在启动时就报出来，不要等到第一个任务请求模型才失败。 */
function readBaseUrl(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const raw = env[name] || fallback;
  const protocol = URL.parse(raw)?.protocol;
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new ConfigError(`${name} 必须是 http 或 https 地址，实际为「${raw}」`);
  }
  return raw.replace(/\/+$/, '');
}
