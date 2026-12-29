import { generateKeyPairSync, sign, verify } from 'node:crypto';

// #region sign
const release = generateKeyPairSync('ed25519');
const attacker = generateKeyPairSync('ed25519');

const payload = JSON.stringify({ version: '1.10.0', sha256: '6a09…' });
const signature = sign(null, Buffer.from(payload), release.privateKey);
const check = (text, signed) => verify(null, Buffer.from(text), release.publicKey, signed);

console.log('原文：', check(payload, signature));
const forged = payload.replace('6a09…', 'bad0…');
console.log('换掉摘要：', check(forged, signature));
console.log(
  '换掉摘要，用自己的密钥重签：',
  check(forged, sign(null, Buffer.from(forged), attacker.privateKey)),
);
console.log('内容没变，重新排版：', check(JSON.stringify(JSON.parse(payload), null, 2), signature));

const old = JSON.stringify({ version: '1.8.0', sha256: 'bb67…' });
console.log('去年签的 1.8.0：', check(old, sign(null, Buffer.from(old), release.privateKey)));
// #endregion sign
