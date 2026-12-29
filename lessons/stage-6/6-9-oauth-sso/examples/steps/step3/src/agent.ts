// 这个命令行用户代理只访问本次实验的两个回环地址。
export function createAgent(origins: string[]) {
  const cookies = new Map<string, { name: string; value: string; path: string }>();

  async function request(href: string | URL, init: RequestInit = {}) {
    const url = new URL(href);
    if (!origins.includes(url.origin)) throw new Error('只允许访问本次实验的服务');
    const headers = new Headers(init.headers);
    const applicable = [...cookies.values()]
      .filter(({ path }) => url.pathname === path || url.pathname.startsWith(`${path}/`))
      .sort((a, b) => b.path.length - a.path.length);
    if (applicable.length)
      headers.set('Cookie', applicable.map(({ name, value }) => `${name}=${value}`).join('; '));
    if (init.method === 'POST') headers.set('Origin', url.origin);
    const response = await fetch(url, {
      ...init,
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split('; ');
      const [name, value] = pair?.split('=') ?? [];
      const path = attributes.find((attribute) => attribute.startsWith('Path='))?.slice(5);
      if (!name || value === undefined || !path) continue;
      const key = `${path} ${name}`;
      if (attributes.includes('Max-Age=0')) cookies.delete(key);
      else cookies.set(key, { name, value, path });
    }
    return response;
  }

  return { request };
}

export function next(response: Response) {
  const location = response.headers.get('location');
  if (!location) throw new Error(`期待跳转，收到 HTTP ${response.status}`);
  return new URL(location, response.url);
}

/** 从应用的登录入口走到回调结束。idp 是身份方的地址，employee 是在身份方确认时用的员工编号 */
export async function signIn(
  agent: ReturnType<typeof createAgent>,
  start: string,
  idp: string,
  employee?: string,
) {
  const entry = await agent.request(start);
  if (entry.status !== 302) return { prompted: false, result: entry };
  const auth = await agent.request(next(entry));
  const prompted = auth.status === 401;
  const redirect = prompted
    ? await agent.request(`${idp}/idp/confirm`, {
        method: 'POST',
        body: new URLSearchParams(employee ? { employee } : {}),
      })
    : auth;
  if (redirect.status !== 302) return { prompted, result: redirect };
  const result = await agent.request(next(redirect));
  return { prompted, result };
}
