// #region return-to
/** 登录后要去的页面：只接受本站的路径，别的一律回到 fallback。做法和 2.14 的 safeReturnTo 相同 */
export function safeReturnTo(returnTo: string | null, origin: string, fallback: string): string {
  if (!returnTo) return fallback;
  try {
    const parsed = new URL(returnTo, origin);
    const path = parsed.pathname + parsed.search + parsed.hash;
    // 路径里的 . 和 .. 归一化之后可能变成 //evil.example，所以把最后要写出去的值再解析一遍
    const written = new URL(path, origin);
    return parsed.origin === origin && written.origin === origin ? path : fallback;
  } catch {
    return fallback;
  }
}
// #endregion return-to
