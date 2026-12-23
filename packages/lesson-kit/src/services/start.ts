import { dockerStatus } from './docker.ts';
import {
  StartAborted,
  throwIfAborted,
  type RunningService,
  type StartContext,
} from './instance.ts';
import { describeLocateMiss, locate } from './locate.ts';
import { startDockerPostgres, startLocalPostgres, usePostgresUrl } from './postgres.ts';
import { startDockerRedis, startLocalRedis, useRedisUrl } from './redis.ts';
import {
  formatSharedMemoryUnavailable,
  ServiceUnavailableError,
  SharedMemoryError,
  sourceLabel,
  SPECS,
  type ServiceKind,
  type ServiceSource,
  type SourceAttempt,
} from './shared.ts';

/** 本机实例等就绪的默认时长：8 个实例同时 initdb 时也够用 */
export const LOCAL_STARTUP_TIMEOUT_MS = 30_000;
/** 容器等就绪的默认时长（不含第一次下载镜像） */
export const DOCKER_STARTUP_TIMEOUT_MS = 120_000;

export interface StartOptions {
  sources: readonly ServiceSource[];
  env: NodeJS.ProcessEnv;
  /** 不给时本机 30 秒、Docker 120 秒 */
  startupTimeoutMs?: number;
  note(text: string): void;
  /** 看护进程收到结束信号时中止启动 */
  signal: AbortSignal;
}

/**
 * 按顺序找来源并起服务。
 * 环境变量是使用者明确指定的：设置了却用不了（连不上、版本低、没权限）时直接报错，
 * 不悄悄换成别的来源，免得以为在用自己的库、实际却不是。
 */
export async function startService(
  kind: ServiceKind,
  options: StartOptions,
): Promise<RunningService> {
  const spec = SPECS[kind];
  const attempts: SourceAttempt[] = [];
  let sharedMemory: string | undefined;
  const context = (defaultTimeout: number): StartContext => ({
    env: options.env,
    startupTimeoutMs: options.startupTimeoutMs ?? defaultTimeout,
    note: (text) => options.note(text),
    signal: options.signal,
  });

  for (const source of options.sources) {
    throwIfAborted(options.signal);
    const where = sourceLabel(spec, source);
    if (source === 'env') {
      const url = options.env[spec.envVar];
      if (url === undefined || url.trim() === '') {
        attempts.push({ source, where, outcome: '没有设置' });
        continue;
      }
      try {
        return kind === 'postgres'
          ? await usePostgresUrl(url.trim())
          : await useRedisUrl(url.trim());
      } catch (error) {
        const outcome = error instanceof Error ? error.message : String(error);
        throw new ServiceUnavailableError(
          kind,
          [...attempts, { source, where, outcome }],
          [
            `环境变量 ${spec.envVar} 设置了，但用不了：${outcome}`,
            `改正这个地址，或者去掉 ${spec.envVar}（去掉后会改用本机安装的 ${spec.label} 或 Docker）。`,
          ].join('\n'),
        );
      }
    }
    if (source === 'local') {
      const located = locate(kind, { env: options.env });
      if (located.found === undefined) {
        attempts.push({ source, where, outcome: describeLocateMiss(kind, located) });
        continue;
      }
      const install = located.found;
      try {
        const ctx = context(LOCAL_STARTUP_TIMEOUT_MS);
        return kind === 'postgres'
          ? await startLocalPostgres(install, ctx)
          : await startLocalRedis(install, ctx);
      } catch (error) {
        if (error instanceof StartAborted || options.signal.aborted) throw new StartAborted();
        if (error instanceof SharedMemoryError) {
          sharedMemory = error.message;
          attempts.push({ source, where, outcome: sharedMemory });
          continue;
        }
        attempts.push({
          source,
          where,
          outcome: `${install.dir} 里的 ${spec.label} ${install.version} 没能启动：${error instanceof Error ? error.message : String(error)}`,
        });
        continue;
      }
    }
    if (source === 'docker') {
      const status = await dockerStatus(options.env);
      if (!status.ok) {
        attempts.push({ source, where, outcome: status.reason ?? '不可用' });
        continue;
      }
      try {
        const ctx = context(DOCKER_STARTUP_TIMEOUT_MS);
        return kind === 'postgres' ? await startDockerPostgres(ctx) : await startDockerRedis(ctx);
      } catch (error) {
        if (error instanceof StartAborted || options.signal.aborted) throw new StartAborted();
        attempts.push({
          source,
          where,
          outcome: `容器没能启动：${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
  }
  throw new ServiceUnavailableError(
    kind,
    attempts,
    sharedMemory === undefined ? undefined : formatSharedMemoryUnavailable(sharedMemory, attempts),
  );
}
