// 解析请求头里的 Cookie。这个文件是现成的，练习里不用改。
// Fastify 本身不解析 Cookie（官方插件 @fastify/cookie 能做），这里只需要按名字取值，几行就够了。

/** 「a=1; b=2」→ Map；同名的取第一个 */
export function parseCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const pair of (header ?? '').split(';')) {
    const at = pair.indexOf('=');
    if (at <= 0) continue;
    const name = pair.slice(0, at).trim();
    if (!cookies.has(name)) cookies.set(name, pair.slice(at + 1).trim());
  }
  return cookies;
}
