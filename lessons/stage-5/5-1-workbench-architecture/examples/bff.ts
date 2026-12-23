/** 打开一次任务详情：浏览器直连两个服务，和经过一层面向前端的服务 */
import { createServer } from 'node:http';
import type { IncomingMessage, RequestListener, Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// region upstream
/** 两个后端服务都只认服务之间用的密钥，错误的写法还各不相同 */
const SERVICE_KEY = 'service-key-for-demo';
const allowed = (request: IncomingMessage) =>
  request.headers.authorization === `Bearer ${SERVICE_KEY}`;

const agent = await start((request, response) => {
  if (!allowed(request))
    return void response.writeHead(401).end('{"error":{"code":"unauthorized"}}');
  response.end(JSON.stringify({ run: { id: 'run_a', status: 'waiting_approval', last_seq: 8 } }));
});
const knowledge = await start((request, response) => {
  if (!allowed(request)) return void response.writeHead(403).end('{"detail":"forbidden"}');
  response.writeHead(503).end('{"detail":"index rebuilding"}'); // 知识库这时不可用
});
// endregion upstream

// region bff
/** 用户身份 → 能看的任务。真实项目里来自登录会话和数据库 */
const sessions = new Map([['sid=lin-session', { account: 'lin', runs: ['run_a'] }]]);

const bff = await start((request, response) => {
  void (async () => {
    const user = sessions.get(request.headers.cookie ?? '');
    const runId = request.url?.split('/').at(-1) ?? '';
    if (!user) return void response.writeHead(401).end('{"code":"login_required"}');
    if (!user.runs.includes(runId)) return void response.writeHead(404).end('{"code":"not_found"}');
    const headers = { authorization: `Bearer ${SERVICE_KEY}` }; // 密钥只在这一侧
    const [run, source] = await Promise.all([
      fetch(`${agent.url}/v1/runs/${runId}`, { headers }),
      fetch(`${knowledge.url}/v1/documents`, { headers }),
    ]);
    const { run: value } = (await run.json()) as { run: { status: string } };
    // 知识库挂了只影响出处这一块，任务照样返回
    const citations = source.ok ? await source.json() : { unavailable: true };
    response.end(JSON.stringify({ status: value.status, citations }));
  })();
});
// endregion bff

// region compare
async function show(name: string, url: string, headers: Record<string, string>): Promise<void> {
  const response = await fetch(url, { headers });
  console.log(`  ${name} → ${response.status} ${await response.text()}`);
}
const leaked = { authorization: `Bearer ${SERVICE_KEY}` };
console.log('直连：页面要拿着服务密钥，自己发两次请求，认两种错误');
await show('Agent 服务', `${agent.url}/v1/runs/run_a`, leaked);
await show('知识库', `${knowledge.url}/v1/documents`, leaked);

console.log('经过 BFF：页面只带登录 Cookie，一次拿齐');
await show('自己的任务', `${bff.url}/tasks/run_a`, { cookie: 'sid=lin-session' });
await show('别人的任务', `${bff.url}/tasks/run_b`, { cookie: 'sid=lin-session' });
await show('没有登录', `${bff.url}/tasks/run_a`, {});
// endregion compare
for (const { server } of [agent, knowledge, bff]) server.close();

async function start(handler: RequestListener): Promise<{ server: Server; url: string }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
