import { createServer } from 'node:http';
import { summarize } from './index.ts';
import { createLab, readSource, samples, type Action, type Scenario } from './lab.ts';

const scenarios: Scenario[] = ['rollout', 'deadline', 'stale-cache'];
const actions: Action[] = ['rollback', 'evidence-only', 'refresh-travel-cache'];
const scenario = scenarios.find((item) => item === process.argv[2]);

if (!scenario) {
  console.error('用法：node src/serve.ts rollout|deadline|stale-cache');
  process.exit(1);
}

const lab = createLab(scenario);
const server = createServer((request, response) => {
  const path = request.url;
  const sample = samples.find((item) => path === `/probe/${item}`);
  const action = actions.find((item) => path === `/ops/${item}`);
  response.setHeader('content-type', 'application/json; charset=utf-8');

  function reply(status: number, body: unknown) {
    response.writeHead(status);
    response.end(`${JSON.stringify(body)}\n`);
  }

  if (request.method === 'GET') {
    if (path === '/health') return reply(200, { status: 'up' });
    if (path === '/logs') return reply(200, lab.logs());
    if (path === '/metrics?window=3') return reply(200, summarize(lab.logs().slice(-3)));
    if (path === '/source/travel') return reply(200, readSource('travel'));
    if (path === '/source/finance') return reply(200, readSource('finance'));
    if (sample) {
      const entry = lab.probe(sample);
      return reply(entry.status, {
        requestId: entry.requestId,
        mode: entry.mode,
        citation: entry.citation,
      });
    }
  }

  if (request.method === 'POST' && action) {
    lab.mitigate(action);
    return reply(200, { applied: action });
  }

  reply(404, { error: 'unknown_route' });
});

// 让系统分配空闲端口，避免碰到已有的本机服务。
server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  if (address && typeof address !== 'string') {
    console.log(`http://127.0.0.1:${address.port}`);
  }
});
