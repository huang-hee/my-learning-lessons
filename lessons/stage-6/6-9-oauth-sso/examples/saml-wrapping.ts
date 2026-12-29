// 签名包装攻击：签名一直是对的，读到的人却被换了。
// 这里的 XML 和签名都简化过（没有规范化，直接对文本签名），只用来看清攻击，不能拿去验真正的 SAML
import { generateKeyPairSync, sign, verify } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');

// #region build
const assertion = (id: string, user: string) =>
  `<Assertion ID="${id}"><NameID>${user}</NameID></Assertion>`;

const signed = assertion('_a1', 'zhang-intern');
const signature = sign(null, Buffer.from(signed), privateKey).toString('base64');
const envelope = `<Signature><Reference URI="#_a1"/><Value>${signature}</Value></Signature>`;

const original = `<Response>${signed}${envelope}</Response>`;
// 张实习生拿着自己的真响应，在前面塞进一段自己写的断言
const wrapped = `<Response>${assertion('_evil', 'cfo')}${signed}${envelope}</Response>`;
// #endregion build

// #region wrong
/** 错误写法：先问「签名对不对」，再另外去找「用户是谁」，两次找的不是同一段 */
function naiveLogin(xml: string) {
  if (!verifiedElement(xml)) return '拒绝';
  return /<NameID>(.*?)<\/NameID>/.exec(xml)?.[1];
}
// #endregion wrong

// #region right
/** 找到签名指着的那一段，验过就返回这一段原文 */
function verifiedElement(xml: string) {
  const id = /<Reference URI="#(.*?)"\/>/.exec(xml)?.[1];
  const value = /<Value>(.*?)<\/Value>/.exec(xml)?.[1] ?? '';
  const element = new RegExp(`<Assertion ID="${id}">.*?</Assertion>`).exec(xml)?.[0];
  if (!element) return null;
  const ok = verify(null, Buffer.from(element), publicKey, Buffer.from(value, 'base64'));
  return ok ? element : null;
}

/** 正确写法：只从验过签名的那一段里读 */
function login(xml: string) {
  const element = verifiedElement(xml);
  return element ? /<NameID>(.*?)<\/NameID>/.exec(element)?.[1] : '拒绝';
}
// #endregion right

console.log(`原来的响应：分两次找 → ${naiveLogin(original)}；只读验过的 → ${login(original)}`);
console.log(`塞了一段之后：分两次找 → ${naiveLogin(wrapped)}；只读验过的 → ${login(wrapped)}`);
