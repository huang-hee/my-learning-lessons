// 一个小服务：POST /api/password 给密码算哈希，GET /api/profile 读一个小文件。
// 哈希用的 crypto.pbkdf2 和读文件用的 fs 都在线程池里执行。

// region imports
import { pbkdf2, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http';
import { promisify } from 'node:util';
import { createLimiter } from './pool.ts';
// endregion imports

const pbkdf2Async = promisify(pbkdf2);

// region options
export interface ServerOptions {
  /** GET /api/profile 返回这个文件的内容 */
  profileFile: string;
  /** PBKDF2 的迭代次数：越大越慢，也越难被暴力破解 */
  iterations?: number;
  /** 同时最多几个哈希在线程池里；默认 2，给读文件等操作留出空位 */
  hashConcurrency?: number;
}
// endregion options

// region password-hasher
/** 返回一个算密码哈希的函数。同一个服务只调用一次，所有请求共用返回的函数 */
export function createPasswordHasher(iterations: number, concurrency: number) {
  // 在外层创建：所有请求的哈希在同一个执行器里排队
  const limiter = createLimiter(concurrency);

  return async (password: string) => {
    const salt = randomBytes(16);
    const key = await limiter.run(() => pbkdf2Async(password, salt, iterations, 32, 'sha256'));
    return { salt: salt.toString('hex'), iterations, hash: key.toString('hex') };
  };
}
// endregion password-hasher

// region create-server
export function createServer({
  profileFile,
  iterations = 600_000,
  hashConcurrency = 2,
}: ServerOptions): Server {
  const hashPassword = createPasswordHasher(iterations, hashConcurrency);
  // endregion create-server

  return createHttpServer((req, res) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    const handle = async () => {
      if (req.method === 'POST' && req.url === '/api/password') {
        const body = (await readJson(req)) as { password?: unknown } | undefined;
        if (typeof body?.password !== 'string') {
          reply(400, { error: '请求体要是 {"password": "…"}' });
          return;
        }
        reply(200, await hashPassword(body.password));
      } else if (req.method === 'GET' && req.url === '/api/profile') {
        reply(200, JSON.parse(await readFile(profileFile, 'utf8')));
      } else {
        reply(404, { error: '没有这个接口' });
      }
    };
    // 出错时简单地返回 500；统一的错误格式在 2.8 讲
    handle().catch((error: unknown) => reply(500, { error: String(error) }));
  });
}

/** 读完请求体并解析成 JSON；不是合法 JSON 时返回 undefined */
async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return undefined;
  }
}
