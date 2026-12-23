// 启动工单台和假的身份提供方，用一个不会自动跳转的「浏览器」把几种请求走一遍。
import { startServers } from './servers.mjs';

const { issuer, site, stop } = await startServers();
const cookies = new Map();

/** 发一个请求，记住本站的 Cookie，不自动跟着跳转。 */
async function send(method, url, { headers = {}, body, own = true } = {}) {
  const response = await fetch(new URL(url, site), {
    method,
    redirect: 'manual',
    headers: {
      ...headers,
      ...(own && { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') }),
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  if (own) {
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
      cookies.set(name, value);
    }
  }
  return {
    status: response.status,
    to: response.headers.get('location'),
    text: await response.text(),
  };
}

const show = (title, { status, text }) => {
  const line = text.startsWith('<') ? '（一个网页）' : text.trim();
  console.log(`   ${title}\n      ${status} ${line}`);
};

/** 从 start 开始，在身份提供方选 user，直到不再跳转。 */
async function login(user, start) {
  cookies.clear();
  let url = start;
  for (let hops = 0; hops < 10; hops++) {
    const response = await send('GET', url, {
      headers: { accept: 'text/html,*/*;q=0.8' },
      own: !url.startsWith(issuer),
    });
    if (response.status !== 302) return response;
    url = response.to;
    if (url.startsWith(`${issuer}/authorize`)) url += `&user=${user}`;
  }
  throw new Error('一直在跳转');
}

/** 按授权码流程走一遍，拿到一张访问令牌，扮演另一个程序。 */
async function accessToken(user) {
  const query = new URLSearchParams({
    client_id: 'agent',
    redirect_uri: 'http://127.0.0.1/callback',
    user,
  });
  const { to } = await send('GET', `${issuer}/authorize?${query}`, { own: false });
  const response = await fetch(`${issuer}/token`, {
    method: 'POST',
    body: new URLSearchParams({
      code: new URL(to).searchParams.get('code'),
      redirect_uri: 'http://127.0.0.1/callback',
    }),
  });
  return (await response.json()).access_token;
}

try {
  console.log('── 1. 接口：没带令牌，带着令牌');
  show('GET /api/notes', await send('GET', '/api/notes', { own: false }));
  const as = async (user) => ({ authorization: `Bearer ${await accessToken(user)}` });
  const ada = await as('ada');
  const bob = await as('bob');
  const created = await send('POST', '/api/notes', {
    headers: ada,
    body: { text: '续约合同' },
    own: false,
  });
  show('ada POST /api/notes', created);

  console.log('── 2. 归属：bob 想看、想删 ada 的笔记');
  const url = `/api/notes/${created.status === 201 ? JSON.parse(created.text).id : 'n1'}`;
  show(`bob GET ${url}`, await send('GET', url, { headers: bob, own: false }));
  show(`bob DELETE ${url}`, await send('DELETE', url, { headers: bob, own: false }));
  show(`ada GET ${url}`, await send('GET', url, { headers: ada, own: false }));

  console.log('── 3. 角色：用量统计');
  show(
    'ada GET /api/admin/usage',
    await send('GET', '/api/admin/usage', { headers: ada, own: false }),
  );
  const root = await as('root');
  show(
    'root GET /api/admin/usage',
    await send('GET', '/api/admin/usage', { headers: root, own: false }),
  );

  console.log('── 4. 浏览器：用公司账号登录，写一条笔记');
  show('ada 打开 /me，一路跳转以后', await login('ada', '/me'));
  const body = { text: '页面上写的' };
  show('POST /desk/notes，只带 Cookie', await send('POST', '/desk/notes', { body }));
  const csrf = await send('GET', '/desk/csrf');
  if (csrf.status === 200) {
    const { headerName, token } = JSON.parse(csrf.text);
    const headers = { [headerName]: token };
    show(
      'POST /desk/notes，再带上 CSRF 令牌',
      await send('POST', '/desk/notes', { headers, body }),
    );
  }
  show('ada 打开 /desk/usage', await send('GET', '/desk/usage'));
} finally {
  await stop();
}
