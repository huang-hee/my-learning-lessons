import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

// region params
/** Argon2id 的三个成本参数：占多少内存（KiB）、算几遍、几条并行的计算链 */
export interface PasswordParams {
  memoryKiB: number;
  passes: number;
  parallelism: number;
}

/**
 * OWASP 密码存储速查表给出的 Argon2id 最低配置之一：19 MiB 内存、2 遍、1 条并行链。
 * 以 OWASP 页面的当前建议为准；判题为了快会传更低的参数，生产环境不能那样设。
 */
export const DEFAULT_PARAMS: PasswordParams = { memoryKiB: 19456, passes: 2, parallelism: 1 };
// endregion params

// region derive
/** 用 Argon2id 从密码和盐算出 32 字节的结果。计算在 libuv 线程池里进行，不占主线程 */
function derive(password: string, salt: Buffer, params: PasswordParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: password,
        nonce: salt,
        memory: params.memoryKiB,
        passes: params.passes,
        parallelism: params.parallelism,
        tagLength: 32,
      },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

const b64 = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');
// endregion derive

// region hash
/**
 * 每次随机生成 16 字节的盐，结果写成 PHC 字符串格式：
 * $argon2id$v=19$m=19456,t=2,p=1$<盐>$<结果>，算法、参数、盐和结果放在一起，验证时不用另外记参数
 */
export async function hashPassword(
  password: string,
  params: PasswordParams = DEFAULT_PARAMS,
): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, params);
  const { memoryKiB: m, passes: t, parallelism: p } = params;
  return `$argon2id$v=19$m=${m},t=${t},p=${p}$${b64(salt)}$${b64(key)}`;
}

/** 用存下来的盐和参数重算一遍，再按位比较 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(stored);
  if (match === null) return false;
  const [, m, t, p, salt, expected] = match as unknown as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const params = { memoryKiB: Number(m), passes: Number(t), parallelism: Number(p) };
  const actual = await derive(password, Buffer.from(salt, 'base64'), params);
  const wanted = Buffer.from(expected, 'base64');
  // timingSafeEqual 的耗时和内容无关，不会因为「前几个字节对上了」而多花时间
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}
// endregion hash

// region authenticate
export interface StoredUser {
  id: string;
  passwordHash: string;
}

/** 用户不存在时拿来比对的哈希：参数和真实用户一样，算一遍的时间也一样 */
const dummies = new Map<string, Promise<string>>();
function dummyHash(params: PasswordParams): Promise<string> {
  const key = JSON.stringify(params);
  let dummy = dummies.get(key);
  if (dummy === undefined) {
    dummy = hashPassword(randomBytes(16).toString('hex'), params);
    dummies.set(key, dummy);
  }
  return dummy;
}

/**
 * 用户名、密码对上了返回用户编号，否则返回 null。
 * 用户不存在时也照样算一遍哈希：不然「用户不存在」比「密码错误」快得多，别人靠响应时间就能试出哪些用户名存在
 */
export async function authenticate(
  findUser: (username: string) => Promise<StoredUser | null>,
  username: string,
  password: string,
  params: PasswordParams = DEFAULT_PARAMS,
): Promise<string | null> {
  const user = await findUser(username);
  if (user === null) {
    await verifyPassword(password, await dummyHash(params));
    return null;
  }
  return (await verifyPassword(password, user.passwordHash)) ? user.id : null;
}
// endregion authenticate
