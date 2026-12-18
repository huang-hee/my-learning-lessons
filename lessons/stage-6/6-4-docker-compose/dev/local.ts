import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { inspect } from 'node:util';
import { CORE_SCHEMA, load, mergeTag } from 'js-yaml';

type Role = 'gateway' | 'backend' | 'catalog';
type Environment = Record<string, string | number>;
type Port =
  string | { host_ip: string; published: number | string; target: number; protocol?: string };
type Dependency = { condition?: string; required?: boolean };
type Mount = string | { type: string; source: string; target: string; read_only?: boolean };
type Healthcheck = {
  test?: string[] | string;
  disable?: boolean;
  interval?: string;
  timeout?: string;
  retries?: number | string;
  start_period?: string;
  start_interval?: string;
};
export type Service = {
  command?: string | string[];
  volumes?: Mount[];
  environment?: Environment | string[];
  ports?: Port[];
  depends_on?: Record<string, Dependency> | string[];
  healthcheck?: Healthcheck;
  network_mode?: string;
  networks?: string[] | Record<string, object | null>;
};

export type Compose = {
  services: Record<Role, Service>;
  networks?: Record<string, { driver?: string } | null>;
};
type Module = { createService: (role: Role, env: Environment) => Server };

export const roles: Role[] = ['gateway', 'backend', 'catalog'];
const composeSchema = CORE_SCHEMA.withTags(mergeTag);

export function readCompose(target: string): Compose {
  return load(readFileSync(join(target, 'compose.yaml'), 'utf8'), {
    schema: composeSchema,
  }) as Compose;
}

export function environment(service: Service): Environment {
  if (!Array.isArray(service.environment)) return service.environment ?? {};
  return Object.fromEntries(
    service.environment.flatMap((entry) => {
      const separator = entry.indexOf('=');
      return separator < 0 ? [] : [[entry.slice(0, separator), entry.slice(separator + 1)]];
    }),
  );
}

export function publishedPort(port: Port) {
  if (typeof port !== 'string') {
    return {
      host: port.host_ip,
      published: String(port.published),
      target: port.target,
      protocol: port.protocol ?? 'tcp',
    };
  }
  // 插值默认值里的冒号属于变量表达式，先隔离最右边的容器端口。
  const match = /^(?:(\d+\.\d+\.\d+\.\d+):)?(.+):(\d+)(?:\/(tcp|udp))?$/.exec(port);
  if (!match) return undefined;
  return {
    host: match[1],
    published: match[2],
    target: Number(match[3]),
    protocol: match[4] ?? 'tcp',
  };
}

export function containerPort(service: Service): number {
  return Number(environment(service)['PORT'] ?? 8080);
}

function shellWords(command: string): string[] | undefined {
  // 只解析普通参数与字面量引号，不调用 shell，不展开变量或执行操作符。
  const words: string[] = [];
  let rest = command.trim();
  while (rest) {
    const word = /^(?:[\w./-]|'[^'\n\r]*'|"[\w./-]*"|\\[\w./-])+(?=[ \t]|$)/.exec(rest)?.[0];
    if (!word) return undefined;
    words.push(word.replace(/\\([\w./-])|'([^']*)'|"([^"]*)"/g, '$1$2$3'));
    rest = rest.slice(word.length).replace(/^[ \t]+/, '');
  }
  return words[0] === 'exec' ? words.slice(1) : words;
}

function healthCommand(service: Service): string[] | undefined {
  if (service.healthcheck?.disable) return undefined;
  const command = service.healthcheck?.test;
  if (typeof command === 'string') return shellWords(command);
  if (command?.[0] === 'CMD') return command.slice(1);
  if (command?.[0] === 'CMD-SHELL' && command.length === 2 && command[1] !== undefined) {
    return shellWords(command[1]);
  }
  return undefined;
}

export function runHealthProbe(target: string, service: Service, port: number): Promise<number> {
  const command = healthCommand(service);
  if (
    !command ||
    command[0] !== 'node' ||
    command[1] !== '/lab/src/probe.mjs' ||
    command.length > 3 ||
    (command[2] !== undefined && !command[2].startsWith('/'))
  ) {
    throw new Error('请为此服务配置本课的 node /lab/src/probe.mjs 健康检查');
  }
  const timeout = Math.min(
    duration('healthcheck.timeout', service.healthcheck?.timeout) || 30_000,
    4000,
  );
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [join(target, 'src/probe.mjs'), ...command.slice(2)],
      { env: { PORT: String(port) }, timeout },
      (error) => {
        if (error === null) return resolve(0);
        if (typeof error.code === 'number') return resolve(error.code);
        if (error.killed) return reject(new Error(`探针未在 ${timeout} ms 内完成`));
        reject(new Error('探针进程异常退出', { cause: error }));
      },
    );
  });
}

const milliseconds: Record<string, number> = {
  h: 3_600_000,
  m: 60_000,
  s: 1000,
  ms: 1,
  us: 0.001,
  µs: 0.001,
  μs: 0.001,
  ns: 0.000001,
};

function duration(field: string, value: unknown): number {
  if (value === undefined || value === '0' || value === '+0' || value === '-0') return 0;
  if (typeof value === 'string') {
    const text = value.replace(/^\+/, '');
    const parts = [...text.matchAll(/(\d+(?:\.\d*)?|\.\d+)(ns|[uµμm]s|[hms])/g)];
    if (text && parts.map(([part]) => part).join('') === text) {
      const total = parts.reduce(
        (sum, [, count, unit]) => sum + Number(count) * (milliseconds[unit ?? ''] ?? 0),
        0,
      );
      if (total === 0 || (total >= 1 && total < 9_223_372_036_855)) return total;
    }
  }
  throw new Error(
    `${field}=${inspect(value, { customInspect: false })} 无效；请使用带单位的时长，如 2s`,
  );
}

function catalogInitMs(catalog: Service): number {
  const configured = String(environment(catalog)['CATALOG_INIT_MS'] ?? '0');
  const effective = interpolate(configured);
  const milliseconds = Number(effective);
  if (!Number.isInteger(milliseconds) || milliseconds < 0) {
    throw new Error(
      `catalog 的 CATALOG_INIT_MS 默认值为 ${inspect(effective)}；请填写非负整数毫秒数，如 3500`,
    );
  }
  return milliseconds;
}

export function validateHealthTiming(services: Compose['services']): void {
  for (const role of roles) {
    const health = services[role].healthcheck;
    if (!health) throw new Error(`${role} 缺少 healthcheck`);
    const interval = duration(`${role}.healthcheck.interval`, health.interval) || 30_000;
    duration(`${role}.healthcheck.timeout`, health.timeout);
    const startPeriod = duration(`${role}.healthcheck.start_period`, health.start_period);
    const startInterval =
      duration(`${role}.healthcheck.start_interval`, health.start_interval) || 5000;
    const configuredRetries = health.retries ?? 0;
    const retries =
      typeof configuredRetries === 'string' && /^\+?\d+$/.test(configuredRetries)
        ? Number(configuredRetries)
        : configuredRetries;
    if (typeof retries !== 'number' || !Number.isSafeInteger(retries) || retries < 0) {
      throw new Error(`${role} 的 healthcheck.retries=${configuredRetries} 应为非负整数`);
    }
    if (role !== 'catalog') continue;
    const init = catalogInitMs(services.catalog);
    // 假设失败探针立即完成，估算最早达到连续失败次数的时刻。
    const firstCounted = startPeriod
      ? Math.ceil(startPeriod / startInterval) * startInterval
      : interval;
    const unhealthy = firstCounted + ((retries || 3) - 1) * interval;
    if (unhealthy < init) {
      throw new Error(
        `catalog 约 ${unhealthy} ms 就可能被判为 unhealthy，当前默认初始化需要 ${init} ms；可调大重试窗口或设置启动宽限期`,
      );
    }
  }
}

async function listen(server: Server, port = 0): Promise<number> {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

async function stop(server: Server): Promise<void> {
  if (!server.listening) return;
  const closed = once(server, 'close');
  server.close();
  server.closeAllConnections();
  await closed;
}

function validateService(target: string, role: Role, service: Service): void {
  const args =
    typeof service.command === 'string' ? service.command.trim().split(/\s+/) : service.command;
  if (
    !args ||
    args.length !== 3 ||
    args[0] !== 'node' ||
    args[1] !== '/lab/src/server.mjs' ||
    args[2] !== role
  ) {
    throw new Error(`${role} 的 command 应启动该角色的 /lab/src/server.mjs`);
  }
  const mount = service.volumes?.find((item) =>
    typeof item === 'string' ? item.split(':')[1] === '/lab/src' : item.target === '/lab/src',
  );
  const source = typeof mount === 'string' ? mount.split(':')[0] : mount?.source;
  const readOnly =
    typeof mount === 'string'
      ? mount.split(':')[2] === 'ro'
      : mount?.type === 'bind' && mount.read_only;
  if (!source || resolve(target, source) !== join(target, 'src') || !readOnly) {
    throw new Error(`${role} 应把本课 src 目录只读挂到 /lab/src`);
  }
}

function interpolate(configured: string, values: Record<string, string | undefined> = {}): string {
  return configured.replace(
    /\$\{([A-Za-z_][\w]*)(?::?-([^{}]*))?\}|\$([A-Za-z_][\w]*)/g,
    (
      _: string,
      braced: string | undefined,
      fallback: string | undefined,
      bare: string | undefined,
    ) => values[braced ?? bare ?? ''] ?? fallback ?? '',
  );
}

function serviceNetworks(service: Service): string[] {
  if (service.network_mode) return [];
  const configured = Array.isArray(service.networks)
    ? service.networks
    : Object.keys(service.networks ?? {});
  return configured.length ? configured : ['default'];
}

function sharesNetwork(compose: Compose, source: Role, next: Role): boolean {
  const other = serviceNetworks(compose.services[next]);
  return serviceNetworks(compose.services[source]).some((name) => {
    if (!other.includes(name)) return false;
    if (name !== 'default' && !Object.hasOwn(compose.networks ?? {}, name)) return false;
    return !['host', 'null'].includes(compose.networks?.[name]?.driver ?? 'bridge');
  });
}

export async function startLocal(target: string, initialDelay = 0, version?: string) {
  const compose = readCompose(target);
  const { services } = compose;
  for (const role of roles) validateService(target, role, services[role]);
  catalogInitMs(services.catalog);
  const { createService } = (await import(join(target, 'src/server.mjs'))) as Module;
  const servers: Server[] = [];
  const close = async () => void (await Promise.all(servers.map(stop)));
  const open = async (server: Server, port = 0) => {
    servers.push(server);
    return { server, port: await listen(server, port) };
  };
  function route(source: Role, name: string, next: Role, port: number): Environment {
    if (!sharesNetwork(compose, source, next)) {
      throw new Error(`${source} 和 ${next} 需要加入同一个可用的 Compose 网络`);
    }
    const value = environment(services[source])[name];
    if (!value) throw new Error(`${source} 缺少 ${name}`);
    const url = new URL(String(value));
    if (
      url.protocol !== 'http:' ||
      url.hostname !== next ||
      Number(url.port || 80) !== containerPort(services[next])
    ) {
      throw new Error(`${source} 的 ${name} 指向 ${value}，期望指向 ${next} 的容器端口`);
    }
    return { [name]: `http://127.0.0.1:${port}` };
  }
  const catalogEnv = {
    CATALOG_INIT_MS: initialDelay,
    POLICY_VERSION: interpolate(String(environment(services.catalog)['POLICY_VERSION'] ?? '2'), {
      TRAVEL_POLICY_VERSION: version,
    }),
  };
  try {
    let catalog = await open(createService('catalog', catalogEnv));
    const backend = await open(
      createService('backend', route('backend', 'CATALOG_URL', 'catalog', catalog.port)),
    );
    const gateway = await open(
      createService('gateway', route('gateway', 'BACKEND_URL', 'backend', backend.port)),
    );
    const port = { gateway: gateway.port, backend: backend.port, catalog: catalog.port };
    return {
      port,
      async get(path: string) {
        const response = await fetch(`http://127.0.0.1:${gateway.port}${path}`, {
          signal: AbortSignal.timeout(3500),
        });
        const body: unknown = await response.json();
        return { status: response.status, body };
      },
      stopCatalog: () => stop(catalog.server),
      async restoreCatalog(status?: number) {
        await stop(catalog.server);
        const server =
          status === undefined
            ? createService('catalog', { ...catalogEnv, CATALOG_INIT_MS: 0 })
            : createServer((_request, response) => {
                response.writeHead(status, { 'content-type': 'application/json' });
                response.end('{}');
              });
        catalog = await open(server, port.catalog);
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
