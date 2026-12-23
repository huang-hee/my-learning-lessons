// 起一个假的身份提供方，再把当前目录的工程打成 jar 启动。
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const IDP = fileURLToPath(new URL('security/src/main/java/demo/FakeIdp.java', import.meta.url));

/** 执行命令，返回退出码。 */
async function run(command, args) {
  const child = spawn(command, args, { stdio: 'inherit' });
  const [code] = await once(child, 'exit');
  return code ?? 1;
}

/** 等到输出里出现 pattern，返回匹配的结果；进程提前退出就报错。 */
function waitFor(child, name, pattern) {
  return new Promise((resolve, reject) => {
    let text = '';
    const read = (part) => {
      text += part;
      const found = pattern.exec(text);
      if (!found) return;
      child.stdout.off('data', read);
      resolve(found);
    };
    child.stdout.setEncoding('utf8').on('data', read);
    child.once('error', reject);
    child.once('exit', () => reject(new Error(`${name}没有启动成功：\n${text}`)));
  });
}

/** 端口写 0 时用空闲的端口。showLogs 为 true 时，把工单台的日志打出来。返回两个地址，和关掉它们的 stop。 */
export async function startServers({ idpPort = 0, port = 0, showLogs = false } = {}) {
  const built = await run('mvn', ['-B', '-q', '-ntp', '-DskipTests', 'clean', 'package']);
  if (built !== 0) process.exit(built);

  // 身份提供方在标准输入关闭时退出
  const idp = spawn('java', [IDP, String(idpPort)], { stdio: ['pipe', 'pipe', 'inherit'] });
  const children = [idp];
  const stop = async () => {
    for (const child of children.reverse()) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      const exited = once(child, 'exit');
      if (child === idp) child.stdin.end();
      else child.kill('SIGTERM');
      await exited;
    }
  };
  try {
    const [issuer] = await waitFor(idp, '身份提供方', /http:\S+/);
    const app = spawn('java', ['-jar', 'target/desk.jar'], {
      env: {
        ...process.env,
        IDP_ISSUER: issuer,
        SERVER_ADDRESS: '127.0.0.1',
        SERVER_PORT: String(port),
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    children.push(app);
    const [, actual] = await waitFor(app, '工单台', /Tomcat started on port (\d+)/);
    // 不显示时也要读走，否则管道写满以后工单台会停住
    if (showLogs) app.stdout.pipe(process.stdout);
    else app.stdout.resume();
    return { issuer, site: `http://127.0.0.1:${actual}`, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
