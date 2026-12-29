import { createHash, randomBytes } from 'node:crypto';
import { errors } from 'jose';
import type { JWTVerifyGetKey } from 'jose';

// #region config
/** 客户在身份平台登记应用后给你的几样东西，加上判题要控制的时钟 */
export interface ClientConfig {
  /** 签发者：和客户给的一字不差，结尾有没有斜杠都要照抄 */
  issuer: string;
  /** 客户端 ID */
  id: string;
  /** 客户端密钥：只在服务端，从环境变量读 */
  secret: string;
  /** 登记过的回调地址 */
  callback: string;
  /** 取过一次公钥之后，隔多少毫秒才允许为了陌生的 kid 再取一次 */
  jwksCooldown: number;
  now: () => number;
  /** 可选：凭据被拒时告诉你原因，用来写日志。里面只有错误码和声明名，没有令牌 */
  onRefused?: (reason: string) => void;
}
// #endregion config

// #region provider
/** 从发现文档里读出来的、代码要用的几项 */
export interface ProviderMetadata {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  /** 撤销端点是可选的，有的身份方没有 */
  revocationEndpoint?: string | undefined;
  /** 按令牌头里的 kid 找出验签用的公钥 */
  keys: JWTVerifyGetKey;
}

export type Client = ClientConfig & { provider: ProviderMetadata };
// #endregion provider

/** 发现文档：字段名由 OpenID Connect Discovery 1.0 规定 */
export interface DiscoveryDocument {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  revocation_endpoint?: string;
  end_session_endpoint?: string;
  scopes_supported?: string[];
  response_types_supported?: string[];
  code_challenge_methods_supported?: string[];
  token_endpoint_auth_methods_supported?: string[];
  id_token_signing_alg_values_supported?: string[];
  backchannel_logout_supported?: boolean;
}

// #region records
/** 一次还没完成的登录，留在服务端 */
export interface Attempt {
  state: string;
  nonce: string;
  verifier: string;
  expiresAt: number;
}

/** 令牌端点的响应：字段名由 RFC 6749 和 OIDC Core 规定，哪些可以不带看后面的问号 */
export interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in?: number;
  refresh_token?: string;
  id_token?: string;
}

export interface Identity {
  issuer: string;
  subject: string;
  /** 身份方会话的编号，后端通道登出时靠它找到是哪一次登录 */
  sid?: string | undefined;
}

export interface Session {
  identity: Identity;
  accessToken: string;
  refreshToken?: string | undefined;
  accessExpiresAt: number;
}
// #endregion records

export const opaque = () => randomBytes(32).toString('base64url');
export const challenge = (value: string) => createHash('sha256').update(value).digest('base64url');

/** 向身份方的端点提交一张表单。网络不通或 5 秒没有响应时抛出 */
export function postForm(
  endpoint: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
) {
  return fetch(endpoint, {
    method: 'POST',
    headers,
    body: new URLSearchParams(fields),
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
}

// #region invalid-token
/** 令牌本身不合格时返回 true；取公钥失败、网络不通这类身份方的问题返回 false */
export function isInvalidToken(error: unknown): error is errors.JOSEError {
  if (!(error instanceof errors.JOSEError)) return false;
  return !['ERR_JOSE_GENERIC', 'ERR_JWKS_TIMEOUT', 'ERR_JWKS_INVALID'].includes(error.code);
}
// #endregion invalid-token

// #region refuse
/** 明确被拒：把原因交给 onRefused，再返回 null。只取错误码和声明名，错误对象里有令牌内容，不能整个记 */
export function refuse(client: ClientConfig, reason: string | errors.JOSEError) {
  if (typeof reason !== 'string') {
    const claim = 'claim' in reason ? ` ${String(reason.claim)}` : '';
    reason = `${reason.code}${claim}`;
  }
  client.onRefused?.(reason);
  return null;
}
// #endregion refuse
