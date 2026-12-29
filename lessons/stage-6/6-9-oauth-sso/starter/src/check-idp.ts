// 对接前自检：拿客户给的四个参数，先看身份方和本应用配不配得上，不登录、不发送密钥。
// 用法：node --env-file=.env src/check-idp.ts；没有配 OIDC_ISSUER 时检查课内的身份方
import * as flow from './index.ts';
import { openLab } from './lab.ts';
import type { DiscoveryDocument } from './protocol.ts';

type Level = '通过' | '注意' | '不行';
type Target = { issuer: string; id: string; secret: string; callback: string };

/** 用 HTTPS，或者是本机地址（只用来练习） */
function safe(address: string) {
  const { protocol, hostname } = new URL(address);
  return protocol === 'https:' || ['127.0.0.1', 'localhost', '[::1]'].includes(hostname);
}

/** 连接和解析的报错是英文的，换成能直接转给对方管理员的话 */
function explain(error: unknown) {
  if (error instanceof SyntaxError) return '返回的不是 JSON，多半是网关的登录页或错误页';
  if (!(error instanceof Error)) return String(error);
  if (error.name === 'TimeoutError') return '5 秒内没有应答';
  if (error.message !== 'fetch failed') return error.message;
  const { code, message } = (error.cause ?? {}) as { code?: string; message?: string };
  return `连不上（${code ?? message ?? '原因不明'}）`;
}

// #region checks
async function check({ issuer, id, secret, callback }: Target) {
  const rows: [Level, string, string][] = [];
  /** 通过时写 good，不通过时按 level 记一行，并写清 bad */
  const add = (item: string, ok: boolean, good: string, level: Level, bad: string) =>
    rows.push(ok ? ['通过', item, good] : [level, item, bad]);
  /** 填的是能用的地址才返回 true */
  const addAddress = (item: string, address: string) => {
    if (!URL.canParse(address)) {
      rows.push(['不行', item, address ? `${address} 不是完整的网址` : '没有填']);
      return false;
    }
    add(item, safe(address), address, '不行', `${address} 要改成 HTTPS`);
    return true;
  };
  /** 对方列了支持哪些：有 wanted 里的就通过，只有别的是不行，没列就要去问 */
  const addSupport = (item: string, listed: string[] = [], ...wanted: string[]) => {
    const matched = listed.filter((name) => wanted.includes(name));
    const need = wanted.join(' 或 ');
    if (listed.length === 0) rows.push(['注意', item, `文档没写，问清支不支持 ${need}`]);
    else
      add(
        item,
        matched.length > 0,
        matched.join('、'),
        '不行',
        `要 ${need}，对方只有 ${listed.join('、')}`,
      );
  };

  add('客户端 ID 和密钥', Boolean(id && secret), '都有', '不行', '缺一个，向身份平台管理员要');
  addAddress('回调地址', callback);
  if (!addAddress('签发者地址', issuer)) return rows;

  const url = `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
  let response: Response;
  let document: DiscoveryDocument;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`${url} 返回 HTTP ${response.status}`);
    document = ((await response.json()) ?? {}) as DiscoveryDocument;
    // 这三个地址少一个就登录不了。先查它们，discover 遇到缺的只会报 Invalid URL
    const required = ['authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const;
    const missing = required.filter((name) => !URL.canParse(document[name]));
    if (missing.length > 0) throw new Error(`${missing.join('、')} 没有写，或者不是完整的网址`);
    await flow.discover({ issuer, id, secret, callback, jwksCooldown: 30_000, now: Date.now });
    rows.push(['通过', '发现文档和签发者', '取得到，两边写的签发者一致']);
  } catch (error) {
    rows.push(['不行', '发现文档和签发者', explain(error)]);
    return rows;
  }

  addSupport('授权码流程', document.response_types_supported, 'code');
  addSupport('PKCE', document.code_challenge_methods_supported, 'S256');
  // 没写这一项时，标准规定的默认值就是 client_secret_basic
  const auth = document.token_endpoint_auth_methods_supported ?? ['client_secret_basic'];
  addSupport('客户端认证', auth, 'client_secret_basic');
  addSupport('签名算法', document.id_token_signing_alg_values_supported, 'RS256', 'ES256');
  const revocation = Boolean(document.revocation_endpoint);
  add('撤销端点', revocation, '有', '注意', '没有，登出照样成功，但刷新令牌只能等它过期');
  const backchannel = document.backchannel_logout_supported === true;
  add('后端通道登出', backchannel, '有', '注意', '没有，员工停用后要等应用会话到期才失效');

  try {
    const jwks = await fetch(document.jwks_uri, { signal: AbortSignal.timeout(5000) });
    if (!jwks.ok) throw new Error(`${document.jwks_uri} 返回 HTTP ${jwks.status}`);
    const { keys = [] } = (await jwks.json()) as { keys?: { kid?: string }[] };
    const named = keys.length > 0 && keys.every(({ kid }) => kid);
    add('公钥集合', named, `${keys.length} 把，都带 kid`, '注意', '是空的，或者有的没带 kid');
  } catch (error) {
    rows.push(['不行', '公钥集合', explain(error)]);
  }

  const skew = Math.round((Date.parse(response.headers.get('date') ?? '') - Date.now()) / 1000);
  if (Number.isNaN(skew)) {
    rows.push(['注意', '两边时钟', '对方的响应没带 Date，看不出差多少，请对方管理员核对']);
  } else {
    const close = Math.abs(skew) <= 30;
    add('两边时钟', close, '相差不到 30 秒', '注意', `对方减本机 ${skew} 秒，代码只容 60 秒`);
  }
  return rows;
}
// #endregion checks

const { OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, OIDC_CALLBACK } = process.env;
const lab = OIDC_ISSUER ? undefined : await openLab(flow);
const target = lab?.clients.get('travel') ?? {
  issuer: OIDC_ISSUER ?? '',
  id: OIDC_CLIENT_ID ?? '',
  secret: OIDC_CLIENT_SECRET ?? '',
  callback: OIDC_CALLBACK ?? '',
};
try {
  const rows = await check(target);
  for (const [level, item, detail] of rows) console.log(`${level}  ${item}：${detail}`);
  if (rows.some(([level]) => level === '不行')) process.exitCode = 1;
} finally {
  await lab?.close();
}
