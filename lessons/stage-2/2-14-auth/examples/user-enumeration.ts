// node examples/user-enumeration.ts：用户不存在时直接返回，靠响应时间就能试出哪些用户名存在
import {
  authenticate,
  hashPassword,
  verifyPassword,
  type StoredUser,
} from '../solution/src/passwords.ts';

const users = new Map<string, StoredUser>([
  ['alice', { id: 'usr_alice', passwordHash: await hashPassword('correct horse battery staple') }],
]);
const findUser = (username: string) => Promise.resolve(users.get(username) ?? null);

// region naive
/** 常见写法：查不到用户就直接返回 */
async function naiveAuthenticate(username: string, password: string): Promise<string | null> {
  const user = await findUser(username);
  if (user === null) return null;
  return (await verifyPassword(password, user.passwordHash)) ? user.id : null;
}
// endregion naive

/** 跑 7 次，去掉第一次，取中位数 */
async function median(run: () => Promise<unknown>): Promise<string> {
  const times: number[] = [];
  for (let i = 0; i < 7; i += 1) {
    const started = performance.now();
    await run();
    if (i > 0) times.push(performance.now() - started);
  }
  return `${times.sort((a, b) => a - b)[3]!.toFixed(2)} 毫秒`;
}

console.log('登录失败的耗时（中位数，数字取决于机器）');
console.log('① 查不到用户就直接返回');
console.log(`   用户名不存在：${await median(() => naiveAuthenticate('mallory', 'guess'))}`);
console.log(`   用户名存在、密码错误：${await median(() => naiveAuthenticate('alice', 'guess'))}`);
console.log('② 用户不存在时也拿占位哈希验证一遍（solution 里的 authenticate）');
console.log(`   用户名不存在：${await median(() => authenticate(findUser, 'mallory', 'guess'))}`);
console.log(
  `   用户名存在、密码错误：${await median(() => authenticate(findUser, 'alice', 'guess'))}`,
);
