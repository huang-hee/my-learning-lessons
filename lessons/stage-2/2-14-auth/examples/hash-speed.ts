// node examples/hash-speed.ts：普通哈希和慢哈希差多少；盐的作用；慢哈希占着线程池时，读文件要排队
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DEFAULT_PARAMS, hashPassword } from '../solution/src/passwords.ts';

// region speed
console.log('① 一秒钟能试多少个密码（数字取决于机器）');
let count = 0;
let started = performance.now();
while (performance.now() - started < 1000) {
  createHash('sha256').update(`password${count}`).digest();
  count += 1;
}
console.log(`   SHA-256：${count.toLocaleString()} 个`);
count = 0;
started = performance.now();
while (performance.now() - started < 1000) {
  await hashPassword(`password${count}`, DEFAULT_PARAMS);
  count += 1;
}
console.log(`   Argon2id（m=19456, t=2, p=1）：${count} 个`);
// endregion speed

// region salt
console.log('② 不加盐：两个用户用了同一个密码，存下来的一模一样');
const plain = (pw: string) => createHash('sha256').update(pw).digest('hex').slice(0, 24);
console.log(`   用户 A：${plain('123456')}…\n   用户 B：${plain('123456')}…`);
console.log('   加盐：每次随机 16 字节，结果各不相同');
console.log(`   用户 A：${await hashPassword('123456', DEFAULT_PARAMS)}`);
console.log(`   用户 B：${await hashPassword('123456', DEFAULT_PARAMS)}`);
// endregion salt

// region threadpool
console.log('③ 同时有 8 个人在登录（8 个 Argon2id），这时读一个文件要等多久');
const readOnce = async () => {
  const t = performance.now();
  await readFile(new URL(import.meta.url));
  return performance.now() - t;
};
console.log(`   平时：${(await readOnce()).toFixed(1)} 毫秒`);
const logins = Array.from({ length: 8 }, () => hashPassword(randomBytes(8).toString('hex')));
console.log(`   8 个哈希正在算：${(await readOnce()).toFixed(1)} 毫秒`);
await Promise.all(logins);
// endregion threadpool
