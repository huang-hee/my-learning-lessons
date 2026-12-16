// 读 /metrics：测试拿指标当同步点（「网关已经断开了这条连接」这类从外面看不到的事）
import { setTimeout as sleep } from 'node:timers/promises';
import { fail, http, short } from './client.ts';
import type { Gateway } from './gateway.ts';

/** 从 /metrics 的文本里取一个指标的值；没有这个指标时返回 null */
export async function metric(gateway: Gateway, name: string): Promise<number | null> {
  const result = await http(gateway, 'GET', '/metrics');
  if (result.status !== 200)
    fail('GET /metrics 应当返回 200', '200', `${result.status}：${short(result.body)}`);
  const match = new RegExp(`^${name}(?:\\{\\})? (\\S+)$`, 'm').exec(result.text);
  return match === null ? null : Number(match[1]);
}

/** 等某个指标变成 value；没有这个指标、或者到时间还不是，给出说明 */
export async function waitMetric(
  gateway: Gateway,
  name: string,
  value: number,
  explain: string,
  timeoutMs = 5000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const current = await metric(gateway, name);
    if (current === null) fail(`/metrics 里没有 ${name}`, `${name} ${value}`, '没有这一行');
    if (current === value) return;
    if (Date.now() > deadline)
      fail(explain, `${name} ${value}`, `${timeoutMs / 1000} 秒后是 ${current}`);
    await sleep(20);
  }
}
