// 现成的文件：发送方怎么签名。真实项目里这段代码在对方那边
import { createHmac } from 'node:crypto';

// #region sign
export function signedHeaders(rawBody: Buffer, secret: Buffer, nowMs: number) {
  const timestamp = String(Math.floor(nowMs / 1000));
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest('hex');
  return {
    'content-type': 'application/json; charset=utf-8',
    'x-webhook-timestamp': timestamp,
    'x-webhook-signature': signature,
  };
}
// #endregion sign
