/** 不封装时，每种失败长得都不一样。node examples/raw-failures.ts */
import { SERVICE_TOKEN, startService, type Fault } from '../service/server.ts';

const faults: Fault[] = ['drop', 'hang', 'hang', 'html', 'cut'];
const service = await startService({ fault: ({ index }) => faults[index - 1] });
const url = `${service.origin}/v1/knowledge-bases/travel/documents/expense-policy/2`;

// #region naive
/** 最常见的写法：发出去，解析 JSON，断言成想要的类型 */
async function readTitle(token: string, signal?: AbortSignal): Promise<string> {
  const headers = { Authorization: `Bearer ${token}` };
  const response = await fetch(url, { headers, signal });
  return ((await response.json()) as { title: string }).title;
}
// #endregion naive

// #region report
async function report(what: string, call: () => Promise<unknown>): Promise<void> {
  try {
    console.log(`${what}\n   返回 ${JSON.stringify(await call())}`);
  } catch (error) {
    const { name, message, cause } = error as Error & { cause?: { code?: string } };
    console.log(`${what}\n   ${name}：${message}${cause?.code ? `（cause：${cause.code}）` : ''}`);
  }
}
// #endregion report

const cancelled = new AbortController();
setTimeout(() => cancelled.abort(), 150);
await report('连接被断开', () => readTitle(SERVICE_TOKEN));
await report('超过时限', () => readTitle(SERVICE_TOKEN, AbortSignal.timeout(100)));
await report('用户取消', () => readTitle(SERVICE_TOKEN, cancelled.signal));
await report('网关返回 502 页面', () => readTitle(SERVICE_TOKEN));
await report('正文传到一半断开', () => readTitle(SERVICE_TOKEN));
await report('令牌不对（401）', () => readTitle('wrong'));
await report('令牌中间有换行', () => readTitle('line1\nline2'));
await service.stop();
