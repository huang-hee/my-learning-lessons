/** secrets 里任意一把密钥算出的签名对得上就通过，轮换期间会有新旧两把 */
export const verifySignature: (
  rawBody: Buffer,
  timestamp: unknown,
  signature: unknown,
  secrets: Buffer[],
) => boolean = () => false;
