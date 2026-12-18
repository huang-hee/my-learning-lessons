// #region signature
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifySignature(
  rawBody: Buffer,
  timestamp: unknown,
  signature: unknown,
  secret: Buffer,
): boolean {
  if (
    typeof timestamp !== 'string' ||
    timestamp.length < 1 ||
    timestamp.length > 12 ||
    /[^0-9]/.test(timestamp)
  )
    return false;
  if (typeof signature !== 'string' || signature.length !== 64 || /[^0-9a-f]/i.test(signature))
    return false;

  const expected = createHmac('sha256', secret)
    .update(timestamp + '.', 'ascii')
    .update(rawBody)
    .digest();

  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}
// #endregion signature
