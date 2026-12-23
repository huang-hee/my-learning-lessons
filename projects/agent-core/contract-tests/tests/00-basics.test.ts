import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it, onTestFinished } from 'vitest';
import { useTarget } from '../src/harness/fixtures.ts';
import { createTempDir, spawnTarget, startupTimeoutMs } from '../src/harness/target.ts';
import { expectResponseStatus } from '../src/harness/status.ts';

const fixture = useTarget();

/** 请求目标原样写进请求行：fetch 会先规整地址，发不出 `//` 这样的目标。 */
function rawStatus(baseUrl: string, target: string): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(baseUrl, { path: target }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.once('error', reject);
    request.end();
  });
}

describe('起始代码已提供：就绪检查与路由', () => {
  it('GET /healthz 不需要密钥，返回 200', async () => {
    const response = await fixture().api.fetch('/healthz');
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

  it('路径逐字匹配：末尾或中间多一个斜杠都返回 404，不重定向，也不当成原来的接口', async () => {
    const { api } = fixture();
    await api.as(null).expectError(404, 'not_found', 'GET', '/healthz/');
    await api.expectError(404, 'not_found', 'POST', '/v1/runs/', { body: { input: '你好' } });
    await api.expectError(404, 'not_found', 'POST', '/v1//runs', { body: { input: '你好' } });
  });

  it('不能当成地址解析的请求目标（GET //）返回 404，之后服务仍能响应', async () => {
    const { baseUrl } = fixture().target;
    expect(await rawStatus(baseUrl, '//')).toBe(404);
    expect(await rawStatus(baseUrl, '/healthz')).toBe(200);
  });
});

describe('起始代码已提供：配置检查', () => {
  it.each([
    ['HEARTBEAT_MS', '0'],
    ['TOOL_TIMEOUT_MS', '0'],
    ['LLM_TIMEOUT_MS', '0'],
    ['HEARTBEAT_MS', '-1'],
    ['TOOL_TIMEOUT_MS', 'abc'],
    ['LLM_TIMEOUT_MS', '1.5'],
    ['PORT', '+4020'],
    ['PORT', '70000'],
    ['API_KEYS', ''],
    ['API_KEYS', ' , '],
    ['LLM_BASE_URL', 'not a url'],
    ['LLM_BASE_URL', 'ftp://127.0.0.1/v1'],
  ])(
    '%s 为 %j 时启动失败（退出码非 0）并指出变量名，而不是带着错误配置运行',
    async (name, value) => {
      const target = await spawnTarget({
        dbPath: join(createTempDir(), 'agent-core.db'),
        env: { [name]: value },
      });
      onTestFinished(() => target.stop());
      const exit = await Promise.race([
        target.exited,
        sleep(startupTimeoutMs()).then(() => undefined),
      ]);
      expect(exit, `${name}=${value} 时服务应退出；它的输出：\n${target.logs()}`).toBeDefined();
      expect(exit?.code).not.toBe(0);
      expect(target.logs(), '输出里应写明是哪个变量').toContain(name);
    },
  );
});
