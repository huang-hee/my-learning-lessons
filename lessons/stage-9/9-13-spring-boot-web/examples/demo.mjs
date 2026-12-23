// 把当前目录的工程打成 jar，用 java -jar 启动，再像前端那样发请求。
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const seconds = (start) => `${((performance.now() - start) / 1000).toFixed(1)} 秒`.padStart(7);

function build() {
  const args = ['-B', '-q', '-ntp', '-DskipTests', 'clean', 'package'];
  const result = spawnSync(process.platform === 'win32' ? 'mvn.cmd' : 'mvn', args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** 服务端日志里只留和这节课有关的几行 */
function printServerLog(chunk) {
  for (const line of String(chunk).split('\n')) {
    const text = /(?:DemoModel|ReplyStreamer|GracefulShutdown)\s*:\s(.*)$/.exec(line)?.[1];
    if (text) console.log(`      服务端日志：${text}`);
  }
}

async function start(port) {
  const server = spawn('java', ['-Xmx256m', '-jar', 'target/chat.jar'], {
    env: {
      ...process.env,
      SERVER_ADDRESS: '127.0.0.1',
      SERVER_PORT: String(port),
      CHAT_HEARTBEAT: '1s',
      CHAT_TIMEOUT: '4s',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  server.stdout.on('data', printServerLog);
  process.once('exit', () => server.kill());
  for (let i = 0; i < 150; i += 1) {
    if (server.exitCode !== null) throw new Error('应用没有启动起来');
    const ready = await fetch(`http://127.0.0.1:${port}/actuator/health`).catch(() => undefined);
    if (ready?.ok) return server;
    await sleep(200);
  }
  throw new Error('应用 30 秒内没有就绪');
}

async function ask(port, body, { stopAfter = Infinity } = {}) {
  const began = performance.now();
  const controller = new AbortController();
  const response = await fetch(`http://127.0.0.1:${port}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    signal: controller.signal,
  });
  console.log(`${seconds(began)}  ${response.status} ${response.headers.get('content-type')}`);
  let events = 0;
  let rest = '';
  try {
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const blocks = (rest + chunk).split('\n\n');
      rest = blocks.pop();
      for (const block of blocks) {
        console.log(`${seconds(began)}  ${block.replaceAll('\n', '  ')}`);
        if (!block.startsWith(':')) events += 1;
      }
      if (events >= stopAfter) {
        controller.abort();
        console.log(`${seconds(began)}  客户端断开`);
        return;
      }
    }
    if (rest !== '') console.log(`         ${rest}`);
    console.log(`${seconds(began)}  响应结束`);
  } catch (error) {
    console.log(`${seconds(began)}  连接断了：${error.message}`);
  }
}

console.log('正在打包……');
build();
const port = await freePort();
const server = await start(port);

console.log('\n第一幕：正常的回复，一片一片地到');
await ask(port, { question: '你好' });

console.log('\n第二幕：请求不对');
await ask(port, { question: '' });
await ask(port, '{"question":');

console.log('\n第三幕：模型出错，一次在开始之前，一次在中途');
await ask(port, { question: '连不上' });
await ask(port, { question: '中途出错' });

console.log('\n第四幕：收到两片就断开，看服务端什么时候停');
await ask(port, { question: '你好' }, { stopAfter: 2 });
await sleep(1000);

console.log('\n第五幕：模型想很久，心跳每 1 秒一次，总时限 4 秒');
await ask(port, { question: '想很久' });

console.log('\n第六幕：回复到一半，服务收到停机信号');
const last = ask(port, { question: '你好' });
await sleep(1000);
const exited = new Promise((resolve) => server.once('exit', resolve));
server.kill('SIGTERM');
await last;
await exited;
console.log('服务已经退出');
