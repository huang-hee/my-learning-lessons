// node examples/jwt-anatomy.ts：JWT 的三段是什么；只签名不加密；照令牌头选算法会被怎样利用
import { createHmac, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { signJwt, verifyJwt } from '../solution/src/jwt.ts';

const secret = randomBytes(32);
const now = Math.floor(Date.now() / 1000);
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

// region anatomy
console.log('① 签一个令牌，按点拆成三段，前两段直接解码');
const token = signJwt(
  { sub: 'usr_alice', aud: 'mll-chat-api', iat: now, exp: now + 300 },
  { alg: 'HS256', secret },
);
const [header, payload, signature] = token.split('.') as [string, string, string];
console.log(`   令牌：${token.slice(0, 60)}…`);
console.log(`   头：${Buffer.from(header, 'base64url').toString()}`);
console.log(`   载荷：${Buffer.from(payload, 'base64url').toString()}`);
console.log(`   签名：${signature.length} 个字符，是对「头.载荷」算出来的 HMAC`);
// endregion anatomy

// region tamper
console.log('② 把载荷里的 sub 改成 usr_admin，签名原样留着');
const tampered = `${header}.${b64({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), sub: 'usr_admin' })}.${signature}`;
try {
  verifyJwt(tampered, secret, { algorithms: ['HS256'], audience: 'mll-chat-api' });
  console.log('   被接受了');
} catch (error) {
  console.log(`   被拒绝：${(error as Error).message}`);
}
// endregion tamper

// region naive
/** 很多早期的库这样写：令牌头说用什么算法，就用什么算法验；key 既可能是共享密钥，也可能是公钥文本 */
function naiveVerify(jwt: string, key: string): unknown {
  const [h = '', p = '', s = ''] = jwt.split('.');
  const alg = (JSON.parse(Buffer.from(h, 'base64url').toString()) as { alg: string }).alg;
  const ok =
    alg === 'none' ||
    (alg === 'HS256' && createHmac('sha256', key).update(`${h}.${p}`).digest('base64url') === s) ||
    (alg === 'RS256' &&
      verify('sha256', Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url')));
  if (!ok) throw new Error('签名不对');
  return JSON.parse(Buffer.from(p, 'base64url').toString());
}
// endregion naive

// region attacks
console.log('③ 服务端用 RS256，公钥以 PEM 文本配置。攻击者手里只有公开的公钥');
const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const claims = b64({ sub: 'usr_admin', aud: 'mll-chat-api', exp: now + 300 });
const noneToken = `${b64({ alg: 'none', typ: 'JWT' })}.${claims}.`;
const hsInput = `${b64({ alg: 'HS256', typ: 'JWT' })}.${claims}`;
const confused = `${hsInput}.${createHmac('sha256', publicPem).update(hsInput).digest('base64url')}`;
for (const [label, forged] of [
  ['alg: none、不签名', noneToken],
  ['alg: HS256、拿公钥文本当密钥签', confused],
] as const) {
  const naive = (() => {
    try {
      return `接受，sub=${(naiveVerify(forged, publicPem) as { sub: string }).sub}`;
    } catch {
      return '拒绝';
    }
  })();
  const strict = (() => {
    try {
      verifyJwt(forged, publicPem, { algorithms: ['RS256'], audience: 'mll-chat-api' });
      return '接受';
    } catch (error) {
      return `拒绝（${(error as Error).message}）`;
    }
  })();
  console.log(`   ${label}：照令牌头选算法 → ${naive}；服务端指定 RS256 → ${strict}`);
}
// endregion attacks
