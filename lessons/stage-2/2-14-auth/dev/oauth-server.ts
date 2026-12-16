// 课程自带的本地授权服务器：判题和示例用它，不访问任何真实的第三方登录服务。
// 只监听 127.0.0.1 的随机端口。实现了授权码模式加 PKCE 的最小子集：/authorize、/token、/userinfo。
// 为了演示攻击，它对没带 code_challenge 的授权请求也照样发授权码（RFC 9700 要求客户端确认服务器支持 PKCE，
// 真实的服务器应该强制 PKCE）。
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface AuthServerOptions {
  clients: { clientId: string; redirectUris: string[] }[];
  /** 可以在同意页上选的用户：sub 是授权服务器给的用户编号 */
  users: { sub: string; name: string }[];
}

export interface AuthServer {
  readonly issuer: string;
  /** /token 收到过几次请求：判题用它看客户端有没有在 state 不符时还去换令牌 */
  readonly tokenRequests: number;
  close(): Promise<void>;
}

interface IssuedCode {
  clientId: string;
  redirectUri: string;
  sub: string;
  challenge: string | undefined;
  expiresAt: number;
  used: boolean;
}

const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function startAuthServer(options: AuthServerOptions): Promise<AuthServer> {
  const codes = new Map<string, IssuedCode>();
  const tokens = new Map<string, { sub: string; expiresAt: number }>();
  let tokenRequests = 0;

  /** 授权请求的参数检查：client_id 要登记过，redirect_uri 要和登记的一字不差，否则不能跳转回去 */
  function checkAuthorize(params: URLSearchParams): string | null {
    const client = options.clients.find((c) => c.clientId === params.get('client_id'));
    if (client === undefined) return '未知的 client_id';
    if (!client.redirectUris.includes(params.get('redirect_uri') ?? ''))
      return 'redirect_uri 没有登记';
    if (params.get('response_type') !== 'code') return '只支持 response_type=code';
    const method = params.get('code_challenge_method');
    if (params.has('code_challenge') && method !== 'S256')
      return '只支持 code_challenge_method=S256';
    return null;
  }

  async function readForm(req: http.IncomingMessage): Promise<URLSearchParams> {
    let body = '';
    for await (const chunk of req) body += String(chunk);
    return new URLSearchParams(body);
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    void (async () => {
      if (req.method === 'GET' && url.pathname === '/authorize') {
        const problem = checkAuthorize(url.searchParams);
        if (problem !== null) {
          res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
          res.end(`授权请求不合法：${problem}`);
          return;
        }
        // 同意页：真实的服务会先让用户登录；这里直接列出用户，点哪个就以谁的身份同意
        const links = options.users
          .map((u) => {
            const approve = new URLSearchParams(url.searchParams);
            approve.set('sub', u.sub);
            return `<li><a href="/authorize/approve?${escapeHtml(approve.toString())}">以 ${escapeHtml(u.name)} 的身份同意</a></li>`;
          })
          .join('');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(
          `<!doctype html><meta charset="utf-8"><title>本地授权服务器</title><h1>是否允许 ${escapeHtml(url.searchParams.get('client_id') ?? '')} 读取你的用户编号？</h1><ul>${links}</ul>`,
        );
        return;
      }
      if (req.method === 'GET' && url.pathname === '/authorize/approve') {
        const params = url.searchParams;
        const problem = checkAuthorize(params);
        const sub = params.get('sub') ?? '';
        if (problem !== null || !options.users.some((u) => u.sub === sub)) {
          res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
          res.end(`授权请求不合法：${problem ?? '未知的用户'}`);
          return;
        }
        const code = randomBytes(24).toString('base64url');
        codes.set(code, {
          clientId: params.get('client_id')!,
          redirectUri: params.get('redirect_uri')!,
          sub,
          challenge: params.get('code_challenge') ?? undefined,
          expiresAt: Date.now() + 60_000,
          used: false,
        });
        const back = new URL(params.get('redirect_uri')!);
        back.searchParams.set('code', code);
        const state = params.get('state');
        if (state !== null) back.searchParams.set('state', state);
        res.writeHead(302, { location: back.toString() });
        res.end();
        return;
      }
      if (req.method === 'POST' && url.pathname === '/token') {
        tokenRequests += 1;
        const form = await readForm(req);
        const issued = codes.get(form.get('code') ?? '');
        const fail = (description: string) =>
          json(res, 400, { error: 'invalid_grant', error_description: description });
        if (form.get('grant_type') !== 'authorization_code') {
          json(res, 400, { error: 'unsupported_grant_type' });
          return;
        }
        if (issued === undefined || issued.expiresAt < Date.now())
          return fail('授权码不存在或已过期');
        // 授权码只能用一次（RFC 9700 4.2.4）：第二次来换，说明它可能被偷了
        if (issued.used) return fail('授权码已经用过');
        issued.used = true;
        if (issued.clientId !== form.get('client_id')) return fail('client_id 不符');
        if (issued.redirectUri !== form.get('redirect_uri')) return fail('redirect_uri 不符');
        if (issued.challenge !== undefined) {
          const verifier = form.get('code_verifier') ?? '';
          const computed = createHash('sha256').update(verifier).digest('base64url');
          if (computed !== issued.challenge) return fail('code_verifier 不符');
        }
        const accessToken = randomBytes(24).toString('base64url');
        tokens.set(accessToken, { sub: issued.sub, expiresAt: Date.now() + 600_000 });
        json(res, 200, { access_token: accessToken, token_type: 'Bearer', expires_in: 600 });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/userinfo') {
        const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
        const found = tokens.get(token);
        if (found === undefined || found.expiresAt < Date.now()) {
          res.writeHead(401, { 'www-authenticate': 'Bearer error="invalid_token"' });
          res.end();
          return;
        }
        const user = options.users.find((u) => u.sub === found.sub)!;
        json(res, 200, { sub: user.sub, name: user.name });
        return;
      }
      res.writeHead(404);
      res.end();
    })().catch(() => {
      res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    issuer: `http://127.0.0.1:${port}`,
    get tokenRequests() {
      return tokenRequests;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
