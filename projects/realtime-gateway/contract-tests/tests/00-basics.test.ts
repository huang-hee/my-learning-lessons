// 起始代码已经提供的部分：就绪检查、不存在的路径、配置不对时启动失败
import { describe, expect, test } from 'vitest';
import { fail, http, short } from '../src/harness/client.ts';
import { spawnGateway, startGateway } from '../src/harness/gateway.ts';
import { closedUrl } from '../src/harness/upstream.ts';

describe('起始代码已提供', () => {
  test('就绪检查 /healthz 返回 200', async () => {
    const gateway = await startGateway({ upstreamUrl: await closedUrl() });
    const result = await http(gateway, 'GET', '/healthz');
    if (result.status !== 200)
      fail('就绪检查没有返回 200', '200', `${result.status}：${short(result.body)}`);
  });

  test('不存在的路径返回 404 not_found', async () => {
    const gateway = await startGateway({ upstreamUrl: await closedUrl() });
    const result = await http(gateway, 'GET', '/nothing-here');
    const code = (result.body as { error?: { code?: string } }).error?.code;
    if (result.status !== 404 || code !== 'not_found') {
      fail('不存在的路径应当返回 404', '404 not_found', `${result.status}：${short(result.body)}`);
    }
  });

  test('配置不合法时启动失败：心跳间隔为 0 时退出码非 0，并说明是哪个变量', async () => {
    const gateway = await spawnGateway({
      upstreamUrl: await closedUrl(),
      env: { HEARTBEAT_MS: '0' },
    });
    const exit = await Promise.race([
      gateway.exited,
      new Promise<null>((resolveTimeout) => setTimeout(() => resolveTimeout(null), 10_000)),
    ]);
    if (exit === null)
      fail('HEARTBEAT_MS=0 时网关照常启动了', '启动失败并退出', '10 秒后进程还在运行');
    if (exit.code === 0) fail('HEARTBEAT_MS=0 时网关退出了，但退出码是 0', '退出码非 0', '0');
    expect(gateway.logs(), '启动失败的输出里应当写出出错的变量名').toContain('HEARTBEAT_MS');
  });
});
