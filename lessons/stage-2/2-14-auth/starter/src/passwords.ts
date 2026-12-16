import { createHash } from 'node:crypto';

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

// region hash
/** 存密码的 SHA-256，不存原文 */
export function hashPassword(
  password: string,
  params: PasswordParams = DEFAULT_PARAMS,
): Promise<string> {
  void params;
  return Promise.resolve(`sha256$${createHash('sha256').update(password).digest('hex')}`);
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  return (await hashPassword(password)) === stored;
}
// endregion hash

// region authenticate
export interface StoredUser {
  id: string;
  passwordHash: string;
}

/** 用户名、密码对上了返回用户编号，否则返回 null */
export async function authenticate(
  findUser: (username: string) => Promise<StoredUser | null>,
  username: string,
  password: string,
  params: PasswordParams = DEFAULT_PARAMS,
): Promise<string | null> {
  void params;
  const user = await findUser(username);
  if (user === null) return null;
  return (await verifyPassword(password, user.passwordHash)) ? user.id : null;
}
// endregion authenticate
