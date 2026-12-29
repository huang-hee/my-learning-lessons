// #region signature
import { createHmac, timingSafeEqual } from 'node:crypto';

/** secrets 里任意一把密钥算出的签名对得上就通过，轮换期间会有新旧两把 */
export function verifySignature(
  rawBody: Buffer,
  timestamp: unknown,
  signature: unknown,
  secrets: Buffer[],
): boolean {
  if (typeof timestamp !== 'string' || !/^[0-9]{1,12}$/.test(timestamp)) return false;
  if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/i.test(signature)) return false;

  const received = Buffer.from(signature, 'hex');
  return secrets.some((secret) => {
    const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
    return timingSafeEqual(expected, received);
  });
}
// #endregion signature
