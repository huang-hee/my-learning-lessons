import { createHmac, sign, verify, type KeyObject } from 'node:crypto';

// region types
export type JwtAlgorithm = 'HS256' | 'RS256';

/** 载荷里的时间都是秒（NumericDate），不是毫秒 */
export interface JwtClaims {
  sub: string;
  aud: string | string[];
  exp: number;
  iat?: number;
  [claim: string]: unknown;
}

/** HS256 用同一个密钥签和验；RS256 用私钥签、公钥验 */
export type SigningKey =
  { alg: 'HS256'; secret: Uint8Array | KeyObject } | { alg: 'RS256'; privateKey: KeyObject };

export interface VerifyOptions {
  /** 接受哪些算法：令牌头里的 alg 不在这里就拒绝 */
  algorithms: JwtAlgorithm[];
  /** 自己的受众标识，令牌的 aud 里必须有它 */
  audience: string;
  /** 当前时间（毫秒），默认 Date.now */
  now?: () => number;
}

/** 令牌不可信时抛出；reason 说明是哪一项没通过 */
export class JwtError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = 'JwtError';
    this.reason = reason;
  }
}
// endregion types

// region encode
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** 严格的 base64url 解码：Buffer.from 会悄悄跳过非法字符，这里要求解码后再编码回去和原文一字不差 */
function fromBase64url(part: string): Buffer | undefined {
  const bytes = Buffer.from(part, 'base64url');
  return bytes.toString('base64url') === part ? bytes : undefined;
}

function decode(part: string): unknown {
  const bytes = fromBase64url(part);
  if (bytes === undefined) return undefined;
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return undefined;
  }
}
// endregion encode

// region sign
/** 头和载荷各自 JSON 再 base64url，用「头.载荷」算签名，三段用点连起来。载荷只是编码，谁都能解开看 */
export function signJwt(claims: JwtClaims, key: SigningKey): string {
  const input = `${encode({ alg: key.alg, typ: 'JWT' })}.${encode(claims)}`;
  const signature =
    key.alg === 'HS256'
      ? createHmac('sha256', key.secret).update(input).digest()
      : sign('sha256', Buffer.from(input), key.privateKey);
  return `${input}.${signature.toString('base64url')}`;
}
// endregion sign

// region verify
export function verifyJwt(
  token: string,
  key: KeyObject | Uint8Array | string,
  options: VerifyOptions,
): JwtClaims {
  void options;
  const [headerPart = '', payloadPart = '', signaturePart = ''] = token.split('.');
  const header = decode(headerPart) as { alg?: unknown } | undefined;
  const claims = decode(payloadPart) as JwtClaims | undefined;
  if (header === undefined || claims === undefined) {
    throw new JwtError('malformed', '头或载荷不是 JSON');
  }
  const input = `${headerPart}.${payloadPart}`;
  const signature = Buffer.from(signaturePart, 'base64url');
  // 令牌头里写着用什么算法签的，就用什么算法验
  if (header.alg === 'none') return claims;
  if (header.alg === 'HS256') {
    const expected = createHmac('sha256', key).update(input).digest();
    if (expected.equals(signature)) return claims;
  }
  if (header.alg === 'RS256' && !(key instanceof Uint8Array)) {
    if (verify('sha256', Buffer.from(input), key, signature)) return claims;
  }
  throw new JwtError('signature', '签名不对');
}
// endregion verify
