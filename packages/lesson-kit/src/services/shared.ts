/**
 * PostgreSQL 和 Redis 两种服务共用的定义：来源、最低版本、Docker 镜像、安装说明和「没有可用来源」时的报错。
 * 只用 Node 内置模块，课程命令（doctor）也会加载它。
 */

export type ServiceKind = 'postgres' | 'redis';

/** env：环境变量给的地址；local：本机安装的程序在临时目录另起一个实例；docker：临时容器 */
export type ServiceSource = 'env' | 'local' | 'docker';

export const DEFAULT_SOURCES: readonly ServiceSource[] = ['env', 'local', 'docker'];

export interface ServiceSpec {
  kind: ServiceKind;
  label: string;
  envVar: string;
  /** 低于它时不用：本机的跳过、环境变量给的直接报错 */
  minVersion: string;
  /** 为什么是这个下限，写进报错 */
  minVersionReason: string;
  dockerImage: string;
  /** 容器里服务监听的端口 */
  containerPort: number;
  /** 镜像压缩后的大致大小，第一次下载时告诉使用者 */
  imageSize: string;
  installUrl: string;
  /** 「本机安装」这条办法的补充说明 */
  installNotes: readonly string[];
  /** 「已有地址」这条办法的写法和要求 */
  envExample: string;
  envNotes: readonly string[];
}

export const DOCKER_INSTALL_URL = 'https://docs.docker.com/get-started/get-docker/';

export const POSTGRES: ServiceSpec = {
  kind: 'postgres',
  label: 'PostgreSQL',
  envVar: 'TEST_DATABASE_URL',
  minVersion: '16',
  minVersionReason:
    '课文里的运行输出、执行计划和错误信息都按 16 及以上的版本核对过；更早的版本输出不同，有的已经停止维护',
  dockerImage: 'postgres:18-alpine',
  containerPort: 5432,
  imageSize: '约 120 MB',
  installUrl: 'https://www.postgresql.org/download/',
  installNotes: [
    '只要装好程序，不用启动它的服务、不用建库：判题会在临时目录里另起一个只给自己用的实例，用完删掉。',
    'macOS 用 Homebrew 装的 postgresql@18 不在 PATH 上也能找到；Linux 的 /usr/lib/postgresql/<版本>/bin、Windows 的 C:\\Program Files\\PostgreSQL\\<版本>\\bin 也会查。',
  ],
  envExample: 'postgres://用户名:密码@主机:端口/postgres',
  envNotes: [
    '这个用户要有建库权限（CREATEDB）：每次判题新建一个随机名字的库，结束时删掉，不动别的库。',
  ],
};

export const REDIS: ServiceSpec = {
  kind: 'redis',
  label: 'Redis',
  envVar: 'TEST_REDIS_URL',
  minVersion: '7.2',
  minVersionReason:
    '课程用的客户端 redis（node-redis）6.x 只支持 Redis 7.2 及以上；限流和锁用到的 EXPIRE 的 NX / GT 选项也要 7.0 起才有',
  dockerImage: 'redis:8-alpine',
  containerPort: 6379,
  imageSize: '约 45 MB',
  installUrl: 'https://redis.io/docs/latest/operate/oss_and_stack/install/install-stack/',
  installNotes: [
    '只要装好程序，不用启动它的服务：判题会在临时目录里另起一个只给自己用的实例，用完关掉。',
    'Windows 上官方文档给的做法是用 Docker，即下面的办法 B。',
  ],
  envExample: 'redis://主机:端口',
  envNotes: [
    '每次判题占用一个空的编号库（SELECT 1～15 中的一个），结束时清空这个库；有数据的库不会被选中。',
    '要允许 CLIENT LIST 命令（用来确认这个库没有别人在用），Redis Cluster 不行（只有 0 号库）。',
  ],
};

export const SPECS: Record<ServiceKind, ServiceSpec> = { postgres: POSTGRES, redis: REDIS };

/** 找过的一个来源和结果，写进报错和 doctor 的输出 */
export interface SourceAttempt {
  source: ServiceSource;
  /** 找的是哪里，如「环境变量 TEST_DATABASE_URL」 */
  where: string;
  /** 结果，如「没有设置」「版本 14.2 太低」 */
  outcome: string;
}

export function sourceLabel(spec: ServiceSpec, source: ServiceSource): string {
  switch (source) {
    case 'env':
      return `环境变量 ${spec.envVar}`;
    case 'local':
      return `本机安装的 ${spec.label}`;
    default:
      return `Docker（${spec.dockerImage}）`;
  }
}

/** 所有来源都不可用：报错写清找过哪里、为什么不行、三种办法 */
export class ServiceUnavailableError extends Error {
  readonly kind: ServiceKind;
  readonly attempts: readonly SourceAttempt[];

  constructor(kind: ServiceKind, attempts: readonly SourceAttempt[], message?: string) {
    super(message ?? formatUnavailable(SPECS[kind], attempts));
    this.name = 'ServiceUnavailableError';
    this.kind = kind;
    this.attempts = attempts;
  }
}

export function formatUnavailable(spec: ServiceSpec, attempts: readonly SourceAttempt[]): string {
  const lines = [
    `没有可用的 ${spec.label}。判题和示例需要 ${spec.label} ${spec.minVersion} 或更高版本，依次找过：`,
    ...attempts.map((attempt, index) => `  ${index + 1}. ${attempt.where}：${attempt.outcome}`),
    '',
    '任选一种办法解决：',
    `  A. 在本机安装 ${spec.label}（推荐，启动最快）：${spec.installUrl}`,
    ...spec.installNotes.map((note) => `     ${note}`),
    `  B. 安装并打开 Docker Desktop：${DOCKER_INSTALL_URL}`,
    `     第一次运行会下载 ${spec.dockerImage} 镜像（${spec.imageSize}），之后每次判题起一个临时容器，用完删除。`,
    `  C. 已经有一个可以随便用的 ${spec.label}：设置环境变量 ${spec.envVar}=${spec.envExample}`,
    ...spec.envNotes.map((note) => `     ${note}`),
    '',
    '装好或设置好之后，运行 pnpm lesson doctor 确认能找到。',
  ];
  return lines.join('\n');
}

/** 本机装了 PostgreSQL，但系统的共享内存用不了（用完了，或在沙盒里）；message 说明原因和怎么处理 */
export class SharedMemoryError extends Error {}

/** 本机的 PostgreSQL 因为共享内存起不来、又没有别的来源时的报错：先说原因和处理办法，不劝人重新安装 */
export function formatSharedMemoryUnavailable(
  reason: string,
  attempts: readonly SourceAttempt[],
): string {
  const others = attempts.filter((attempt) => attempt.source !== 'local');
  return [
    '本机安装的 PostgreSQL 现在起不来。',
    reason,
    '',
    ...(others.length === 0
      ? []
      : [
          '别的来源也没有可用的：',
          ...others.map((attempt) => `  - ${attempt.where}：${attempt.outcome}`),
          '',
        ]),
    '处理好之后，运行 pnpm lesson doctor 确认。',
  ].join('\n');
}

/** 取第一个形如 16、16.4、7.2.5 的版本号 */
export function extractVersion(text: string): string | undefined {
  return /(\d+(?:\.\d+){0,2})/.exec(text)?.[1];
}

export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function tooOldMessage(spec: ServiceSpec, version: string): string {
  return `版本 ${version} 低于要求的 ${spec.minVersion}（${spec.minVersionReason}）`;
}

/**
 * 把地址里的密码换成 ***，用在输出和报错里。按字符串处理，new URL 解析不了的写法
 * （如 postgres://me@/mydb?host=/var/run/postgresql）也能隐去：
 * 用户信息里的密码，以及查询参数里的 password、sslpassword 等。
 */
export function redactUrl(url: string): string {
  return url
    .replace(/^([a-z][a-z0-9+.-]*:\/\/[^:/?#@]*:)[^@/?#]*@/i, '$1***@')
    .replace(/([?&;](?:[a-z_]*pass(?:word)?|pwd|requirepass)=)[^&#]*/gi, '$1***');
}
