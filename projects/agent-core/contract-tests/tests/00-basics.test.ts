import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it, onTestFinished } from 'vitest';
import { useTarget } from '../src/harness/fixtures.ts';
import { createTempDir, spawnTarget, startupTimeoutMs } from '../src/harness/target.ts';
import { expectResponseStatus } from '../src/harness/status.ts';

const fixture = useTarget();

describe('起始代码已提供：就绪检查与路由', () => {
  it('GET /healthz 不需要密钥，返回 200', async () => {
    const response = await fetch(`${fixture().target.baseUrl}/healthz`);
    await expectResponseStatus(response, 200);
  });

  it('不存在的接口返回 404 not_found', async () => {
    await fixture().api.expectError(404, 'not_found', 'GET', '/v1/unknown');
  });

  it('/v1 以外不存在的路径不需要密钥，返回 404 not_found', async () => {
    await fixture().api.as(null).expectError(404, 'not_found', 'GET', '/unknown');
  });

  it('已有路径的其他方法返回 404 not_found', async () => {
    await fixture().api.expectError(404, 'not_found', 'DELETE', '/v1/runs');
  });
});

describe('起始代码已提供：配置检查', () => {
  it.each(['HEARTBEAT_MS', 'TOOL_TIMEOUT_MS', 'LLM_TIMEOUT_MS'])(
    '%s 为 0 时启动失败（退出码非 0），而不是带着错误配置运行',
    async (name) => {
      const target = await spawnTarget({
        dbPath: join(createTempDir(), 'agent-core.db'),
        env: { [name]: '0' },
      });
      onTestFinished(() => target.stop());
      const exit = await Promise.race([
        target.exited,
        sleep(startupTimeoutMs()).then(() => undefined),
      ]);
      expect(exit, `${name}=0 时服务应退出；它的输出：\n${target.logs()}`).toBeDefined();
      expect(exit?.code).not.toBe(0);
    },
  );
});
