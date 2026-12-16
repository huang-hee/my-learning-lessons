import { dockerStatus, imagePresent } from './docker.ts';
import { describeLocateMiss, locate } from './locate.ts';
import {
  compareVersions,
  DEFAULT_SOURCES,
  formatUnavailable,
  redactUrl,
  sourceLabel,
  SPECS,
  tooOldMessage,
  type ServiceKind,
  type ServiceSource,
  type SourceAttempt,
} from './shared.ts';

/**
 * 只看「会用哪一种来源」，不真的起服务：给 pnpm lesson doctor 和课程命令的事先检查用。
 * 环境变量给的地址会真的连一次（取版本号）；本机程序只运行 --version；Docker 只问服务端版本。
 */
export interface ServiceDetection {
  kind: ServiceKind;
  ok: boolean;
  source?: ServiceSource;
  /** 本机程序、外部服务的版本；Docker 来源是镜像标签 */
  version?: string;
  /** 程序目录、外部地址（密码已隐去）、镜像名 */
  detail?: string;
  /** 用这个来源时值得提醒的情况，如第一次会下载镜像 */
  note?: string;
  /** Docker 来源、镜像还不在本机：判题之前要先 pullServiceImage */
  imageMissing?: boolean;
  /** 找过但没用上的来源 */
  attempts: SourceAttempt[];
  /** ok 为 false 时给使用者的完整说明 */
  message?: string;
}

export interface DetectOptions {
  env?: NodeJS.ProcessEnv;
  sources?: readonly ServiceSource[];
}

async function externalVersion(
  kind: ServiceKind,
  url: string,
): Promise<{ version: string; supported: boolean }> {
  // 按需加载：只有设置了环境变量时才需要数据库驱动
  if (kind === 'postgres') {
    const { postgresVersion, MIN_VERSION_NUM } = await import('./postgres.ts');
    const info = await postgresVersion(url);
    return { version: info.version, supported: info.versionNum >= MIN_VERSION_NUM };
  }
  const { redisVersion } = await import('./redis.ts');
  const version = await redisVersion(url);
  return { version, supported: compareVersions(version, SPECS.redis.minVersion) >= 0 };
}

export async function detectService(
  kind: ServiceKind,
  options: DetectOptions = {},
): Promise<ServiceDetection> {
  const env = options.env ?? process.env;
  const spec = SPECS[kind];
  const attempts: SourceAttempt[] = [];

  for (const source of options.sources ?? DEFAULT_SOURCES) {
    const where = sourceLabel(spec, source);
    if (source === 'env') {
      const url = env[spec.envVar]?.trim();
      if (url === undefined || url === '') {
        attempts.push({ source, where, outcome: '没有设置' });
        continue;
      }
      // 设置了就只用它，和真正启动时一致
      let problem: string | undefined;
      let version: string | undefined;
      try {
        const found = await externalVersion(kind, url);
        version = found.version;
        if (!found.supported) problem = tooOldMessage(spec, version);
      } catch (error) {
        problem = `连不上 ${redactUrl(url)}：${error instanceof Error ? error.message : String(error)}`;
      }
      if (problem === undefined) {
        return { kind, ok: true, source, version: version!, detail: redactUrl(url), attempts };
      }
      return {
        kind,
        ok: false,
        attempts: [...attempts, { source, where, outcome: problem }],
        message: `环境变量 ${spec.envVar} 设置了，但用不了：${problem}\n改正这个地址，或者去掉 ${spec.envVar}（去掉后会改用本机安装的 ${spec.label} 或 Docker）。`,
      };
    }
    if (source === 'local') {
      const located = locate(kind, { env });
      if (located.found !== undefined) {
        return {
          kind,
          ok: true,
          source,
          version: located.found.version,
          detail: located.found.dir,
          attempts,
        };
      }
      attempts.push({ source, where, outcome: describeLocateMiss(kind, located) });
      continue;
    }
    const status = await dockerStatus(env);
    if (status.ok) {
      const present = await imagePresent(spec.dockerImage, env);
      return {
        kind,
        ok: true,
        source,
        version: spec.dockerImage.split(':')[1] ?? spec.dockerImage,
        detail: `${spec.dockerImage}，Docker ${status.version ?? ''}`.trim(),
        ...(present
          ? {}
          : { note: `第一次使用会下载镜像（${spec.imageSize}）`, imageMissing: true }),
        attempts,
      };
    }
    attempts.push({ source, where, outcome: status.reason ?? '不可用' });
  }
  return { kind, ok: false, attempts, message: formatUnavailable(spec, attempts) };
}
