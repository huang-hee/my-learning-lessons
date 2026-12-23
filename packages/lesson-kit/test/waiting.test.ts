import { expect, it } from 'vitest';
import { waitingFor } from '../src/waiting/index.ts';

it('等到时返回结果，不影响其他错误', async () => {
  await expect(waitingFor('结果', () => Promise.resolve(1))).resolves.toBe(1);
  await expect(waitingFor('结果', () => Promise.reject(new Error('别的错')))).rejects.toThrow(
    '别的错',
  );
});

it('等到超时时说出等的是什么，并把请求一起停掉', async () => {
  let signal: AbortSignal | undefined;
  const wait = waitingFor(
    '响应头：先返回流式响应，再逐片读模型',
    (given) => {
      signal = given;
      return new Promise(() => {});
    },
    0.05,
  );
  await expect(wait).rejects.toThrow(
    '判题等了 0.05 秒没有等到响应头：先返回流式响应，再逐片读模型\n期望：0.05 秒内等到\n实际：一直没有等到',
  );
  expect(signal?.aborted).toBe(true);
});
