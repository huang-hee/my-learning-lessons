import {
  createHmac,
  createPublicKey,
  createSecretKey,
  sign,
  timingSafeEqual,
  verify,
  type KeyObject,
} from 'node:crypto';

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

// region check-signature
/** 按调用方指定的算法验签：密钥的类型也要和算法对得上，一个密钥只用于一种算法 */
function signatureValid(
  alg: JwtAlgorithm,
  input: string,
  signature: Buffer,
  key: KeyObject | Uint8Array | string,
): boolean {
  if (alg === 'HS256') {
    // HS256 的密钥只收字节：字符串多半是公钥的 PEM 文本，拿它当共享密钥正是「换算法」攻击
    if (typeof key === 'string') return false;
    const secret = key instanceof Uint8Array ? createSecretKey(key) : key;
    if (secret.type !== 'secret') return false;
    const expected = createHmac('sha256', secret).update(input).digest();
    return expected.length === signature.length && timingSafeEqual(expected, signature);
  }
  if (key instanceof Uint8Array) return false;
  const publicKey = typeof key === 'string' ? createPublicKey(key) : key;
  if (publicKey.type !== 'public') return false;
  return verify('sha256', Buffer.from(input), publicKey, signature);
}
// endregion check-signature

// region verify
export function verifyJwt(
  token: string,
  key: KeyObject | Uint8Array | string,
  options: VerifyOptions,
): JwtClaims {
  const parts = token.split('.');
  if (parts.length !== 3) throw new JwtError('malformed', '令牌不是三段');
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const header = decode(headerPart) as { alg?: unknown; crit?: unknown } | undefined;
  const claims = decode(payloadPart) as JwtClaims | undefined;
  const signature = fromBase64url(signaturePart);
  if (header === undefined || claims === undefined || signature === undefined)
    throw new JwtError('malformed', '不是合法的 base64url，或头、载荷不是 JSON');
  // 算法由服务端决定，不听令牌头的：alg 是 none、或者不是事先约定的那种，都拒绝
  const alg = header.alg;
  if (!options.algorithms.includes(alg as JwtAlgorithm)) {
    throw new JwtError('algorithm', `不接受算法 ${String(alg)}`);
  }
  // crit 列出的扩展必须全都认识才能接受（RFC 7515 第 4.1.11 节）；这里一个扩展都不支持
  if (header.crit !== undefined) throw new JwtError('crit', '令牌要求理解本服务不支持的扩展');
  const input = `${headerPart}.${payloadPart}`;
  if (!signatureValid(alg as JwtAlgorithm, input, signature, key)) {
    throw new JwtError('signature', '签名不对');
  }
  // 签名对了才看内容：过期时间必须有、而且还没到；有 nbf 时不能早于它；受众必须包含自己
  const nowSeconds = (options.now ?? Date.now)() / 1000;
  if (typeof claims.exp !== 'number' || claims.exp <= nowSeconds) {
    throw new JwtError('expired', '令牌已过期或没有过期时间');
  }
  if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf > nowSeconds)) {
    throw new JwtError('not-before', '令牌还没到生效时间');
  }
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(options.audience)) throw new JwtError('audience', '令牌不是发给本服务的');
  return claims;
}
// endregion verify
