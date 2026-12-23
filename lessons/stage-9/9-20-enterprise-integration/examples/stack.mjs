// 起一整套：临时的 PostgreSQL、假的身份提供方、假的企业审批系统，还有当前目录里的对接服务。
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { startEnterprise } from './enterprise.mjs';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const SERVICES = here('../../../../packages/lesson-kit/src/services/cli.ts');

/** 密钥每次启动现生成，只在内存和子进程的环境变量里。 */
const secret = () => randomBytes(32).toString('hex');

/** 每个 Java 进程的内存上限。写错了代码，也不会占满整台电脑。 */
const heap = (megabytes) => [`-Xmx${megabytes}m`, '-XX:+ExitOnOutOfMemoryError'];

const TAKEN = '被别的程序占着，和你的代码无关。关掉那个程序，或者过一会儿重试';

/** 执行命令，返回退出码。 */
export async function run(command, args, env = {}) {
  const windows = process.platform === 'win32';
  const child = spawn(windows && command === 'mvn' ? 'mvn.cmd' : command, args, {
    stdio: ['ignore', 'inherit', 'inherit'],
    shell: windows && command === 'mvn',
    env: { ...process.env, ...env },
  });
  const [code] = await once(child, 'exit');
  return code ?? 1;
}

/** 启动一个进程，等到输出里出现 pattern。没等到就退出时，把它说过的话带上。 */
async function launch(name, command, args, env, pattern) {
  const child = spawn(command, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });
  const exited = once(child, 'exit');
  let text = '';
  let stopping = false;
  let starved = false;
  const found = new Promise((resolve) => {
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (part) => {
        starved ||= part.includes('java.lang.OutOfMemoryError');
        // 找到以后不再攒着，一直运行的服务日志很多
        if (text === undefined) return;
        text += part;
        const match = pattern.exec(text);
        if (!match) return;
        text = undefined;
        resolve(match);
      });
    }
  });
  const limit = args.find((arg) => arg.startsWith('-Xmx'))?.slice(4, -1);
  const hungry =
    `${name}用的内存超过了 ${limit} MB 的上限，已经停下。` +
    '多半是有个循环停不下来，还一直往集合里加东西；先看最近改过的循环和重试';
  void exited.then(() => {
    // 用到一半才超过上限的，在这里说；启动时就超过的，由下面抛出
    if (starved && !stopping && text === undefined) console.error(`\n${hungry}`);
  });
  const match = await Promise.race([found, exited.then(() => undefined)]);
  if (match === undefined) {
    if (starved) throw new Error(hungry);
    if (/already in use/i.test(text)) throw new Error(`${name}要用的端口${TAKEN}`);
    throw new Error(`${name}没有启动成功：\n${text}`);
  }
  return {
    match,
    /** 数据库和身份提供方在标准输入关闭时退出，对接服务收到 SIGTERM 时退出。 */
    async stop(signal) {
      if (child.exitCode !== null || child.signalCode !== null) return;
      stopping = true;
      if (signal) child.kill(signal);
      else child.stdin.end();
      await exited;
    },
  };
}

/** 临时的 PostgreSQL。env 是 Spring Boot 要用的环境变量，stop 以后数据一起删除。 */
export async function startDatabase() {
  const database = await launch(
    '临时的 PostgreSQL ',
    process.execPath,
    [SERVICES, 'postgres'],
    {},
    /postgres:\/\/\S+/,
  );
  const url = new URL(database.match[0]);
  const env = {
    SPRING_DATASOURCE_URL: `jdbc:postgresql://${url.host}${url.pathname}`,
    SPRING_DATASOURCE_USERNAME: decodeURIComponent(url.username),
    SPRING_DATASOURCE_PASSWORD: decodeURIComponent(url.password),
  };
  return { env, stop: database.stop };
}

export async function startStack({
  idpPort = 0,
  port = 0,
  enterprisePort = 0,
  settings = {},
} = {}) {
  const keys = {
    IDP_CLIENT_SECRET: secret(),
    ENTERPRISE_API_KEY: secret(),
    WEBHOOK_SECRET: secret(),
  };
  const stack = { stop };
  let database;
  let idp;
  let enterprise;
  let app;

  async function startIdp() {
    const at = stack.issuer ? new URL(stack.issuer).port : String(idpPort);
    const args = [...heap(256), here('FakeIdp.java'), at];
    idp = await launch('身份提供方', 'java', args, keys, /http:\S+/);
    stack.issuer = idp.match[0];
  }

  async function startApp(changes = {}) {
    app = await launch(
      '对接服务',
      'java',
      [...heap(512), '-jar', 'target/bridge.jar'],
      {
        ...keys,
        ...database.env,
        IDP_ISSUER: stack.issuer,
        ENTERPRISE_BASE_URL: enterprise.url,
        SERVER_PORT: String(port),
        ...settings,
        ...changes,
      },
      /Tomcat started on port (\d+)/,
    );
    stack.site = `http://127.0.0.1:${app.match[1]}`;
    // 对接服务会把请求编号原样写回响应头，借它确认连上的是刚启动的这个
    const id = randomUUID();
    const answer = await fetch(`${stack.site}/healthz`, { headers: { 'X-Request-Id': id } });
    if (answer.headers.get('x-request-id') !== id) throw new Error(`对接服务的端口${TAKEN}`);
  }

  async function stop() {
    // 按依赖的反方向关：先关用别人的，再关被用的
    await app?.stop('SIGTERM');
    await enterprise?.stop();
    await idp?.stop();
    await database?.stop();
  }

  try {
    database = await startDatabase();
    await startIdp();
    enterprise = await startEnterprise({
      port: enterprisePort,
      apiKey: keys.ENTERPRISE_API_KEY,
      secret: keys.WEBHOOK_SECRET,
      site: () => stack.site,
    });
    await startApp();
  } catch (error) {
    await stop();
    if (error.code === 'EADDRINUSE') {
      throw new Error(`端口 ${error.port} ${TAKEN}`, { cause: error });
    }
    throw error;
  }
  return Object.assign(stack, {
    enterprise,
    /** 交给子进程的环境变量，改了要重启才生效 */
    keys,
    startIdp,
    stopIdp: () => idp.stop(),
    startApp,
    stopApp: () => app.stop('SIGTERM'),
  });
}
