// 同一件事，两个平台的签名写法不同
import { createHmac, timingSafeEqual } from 'node:crypto';

const hmac = (secret: string, text: string) =>
  createHmac('sha256', secret).update(text).digest('hex');
/** 比字节数，不比字符数：头里混进 é 这种字符时，字符数相同、字节数不同，timingSafeEqual 会抛异常 */
function same(a: string, b: string) {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
}

// #region github
/** GitHub：X-Hub-Signature-256: sha256=<十六进制>，只签正文 */
function verifyGitHub(body: string, header: string, secret: string) {
  return same(header, `sha256=${hmac(secret, body)}`);
}
// #endregion github

// #region stripe
/** Stripe：Stripe-Signature: t=<秒>,v1=<十六进制>[,v1=…]，签「时间戳.正文」 */
function verifyStripe(body: string, header: string, secret: string, nowSeconds: number) {
  const pairs = header.split(',').map((part) => {
    const [name = '', value = ''] = part.split('='); // 只写了 v1、没有等号时，值当成空的
    return [name, value] as const;
  });
  const timestamp = pairs.find(([name]) => name === 't')?.[1] ?? '';
  const expected = hmac(secret, `${timestamp}.${body}`);
  const matched = pairs.some(([name, value]) => name === 'v1' && same(value, expected));
  return matched && Math.abs(nowSeconds - Number(timestamp)) <= 300;
}
// #endregion stripe

const secret = "It's a Secret to Everybody"; // GitHub 文档里公开的测试值
const github = `sha256=${hmac(secret, 'Hello, World!')}`;
console.log(github);
console.log(`GitHub，刚收到 → ${verifyGitHub('Hello, World!', github, secret)}`);
console.log(`GitHub，一年后重放 → ${verifyGitHub('Hello, World!', github, secret)}`);

const now = 1_800_000_000;
const stripe = `t=${now},v1=${hmac('old', `${now}.{}`)},v1=${hmac('new', `${now}.{}`)}`;
console.log(`Stripe，轮换期间带两个签名 → ${verifyStripe('{}', stripe, 'new', now)}`);
console.log(`Stripe，一年后重放 → ${verifyStripe('{}', stripe, 'new', now + 31_536_000)}`);
