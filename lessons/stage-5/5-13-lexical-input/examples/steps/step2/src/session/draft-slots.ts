import { parseDraftKey } from '../platform/draft-key.ts';

// #region old-key
/** 早先的键是 workbench:draft:<账号>:<会话>，两段都没有编码 */
export function oldDraftKey(key: string): string | null {
  const parsed = parseDraftKey(key);
  if (parsed?.module !== 'chat' || parsed.object.length !== 1) return null;
  const parts = [parsed.account, parsed.object[0]!];
  // 账号 a:b 的会话 c，和账号 a 的会话 b:c，写出来是同一个键。分不清是谁的就不读，也不删
  return parts.some((part) => part.includes(':')) ? null : `workbench:draft:${parts.join(':')}`;
}
// #endregion old-key

// #region broken
/** 读不出来的草稿另存一份，每份一个键：<草稿键>/broken/<时间> */
const brokenPrefix = (key: string) => `${key}/broken/`;

/** 只留最近几份 */
const KEPT = 3;

const brokenKeys = (key: string) =>
  Object.keys(localStorage)
    .filter((name) => name.startsWith(brokenPrefix(key)))
    .toSorted();

/** 每一份都是原文，先坏的在前 */
export const readBroken = (key: string) =>
  brokenKeys(key).map((name) => localStorage.getItem(name) ?? '');

export function addBroken(key: string, raw: string): void {
  const last = Number(brokenKeys(key).at(-1)?.slice(brokenPrefix(key).length) ?? 0);
  // 同一毫秒里坏了两份，或者系统时间调回去了，也排在上一份后面
  localStorage.setItem(brokenPrefix(key) + Math.max(Date.now(), last + 1), raw);
  // 每坏一次多一份，不清理会一直占着本机存储
  brokenKeys(key)
    .slice(0, -KEPT)
    .forEach((name) => localStorage.removeItem(name));
}

export function forgetBroken(key: string): void {
  brokenKeys(key).forEach((name) => localStorage.removeItem(name));
}
// #endregion broken
