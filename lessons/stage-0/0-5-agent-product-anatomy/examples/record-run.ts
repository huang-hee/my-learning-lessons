// 跑一次真实的任务，按幕打印全链路上发生的事：
// 启动模拟模型和 2.19 的 Agent 服务（Node 参考实现），这个脚本扮演浏览器里的界面。
// 在课程目录 lessons/stage-0/0-5-agent-product-anatomy 下运行：node examples/record-run.ts

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { confirmOwner } from '../../../../packages/lesson-kit/src/ports/index.ts';
import { startMockLlm } from '../../../../packages/mock-llm/src/index.ts';
import { readSse } from './sse.ts';

const SERVICE_DIR = join(import.meta.dirname, '..', '..', '..', '..', 'projects/agent-core/node');
const API_KEY = 'demo-key';

interface AgentEvent {
  seq: number;
  type: string;
  data: Record<string, unknown>;
}

/** 让系统挑一个空闲端口，避免和别的服务冲突 */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === 'string') throw new Error('没有拿到空闲端口');
  return address.port;
}

/** 一行写清一个事件：序号、类型和最关键的字段 */
function describe(event: AgentEvent): string {
  const { data } = event;
  const detail: Record<string, () => string> = {
    'message.delta': () => `「${String(data['delta'])}」`,
    'message.completed': () => `整段「${String(data['content'])}」`,
    'tool.requested': () => `${String(data['name'])} ${JSON.stringify(data['arguments'])}`,
    'tool.approval_required': () => `${String(data['name'])} 等用户确认`,
    'tool.approval_resolved': () => `决定 ${String(data['decision'])}`,
    'tool.completed': () => `结果 ${JSON.stringify(data['result'])}`,
    'run.completed': () => `最终回复「${String(data['output'])}」`,
  };
  return `  #${event.seq} ${event.type.padEnd(22)} ${detail[event.type]?.() ?? ''}`.trimEnd();
}

const mock = await startMockLlm();
const dataDir = mkdtempSync(join(tmpdir(), 'mll-0-5-'));
const port = await freePort();
const base = `http://127.0.0.1:${port}/v1`;
const headers = { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' };

// 服务从环境变量读配置：模型地址指向模拟模型，数据文件放在临时目录
const service = spawn(process.execPath, ['src/main.ts'], {
  cwd: SERVICE_DIR,
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(port),
    API_KEYS: API_KEY,
    DB_PATH: join(dataDir, 'agent-core.db'),
    LLM_BASE_URL: mock.baseUrl,
  },
  // 平时的日志不显示，报错直接显示出来
  stdio: ['ignore', 'ignore', 'inherit'],
});
// 现在就开始等：进程退出之后再等 exit 事件，等不到
const exited = new Promise((resolve) => service.once('exit', resolve));

try {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const ok = await fetch(`http://127.0.0.1:${port}/healthz`, {
      signal: AbortSignal.timeout(1000),
    }).then(
      (response) => response.ok,
      () => false,
    );
    const code = service.exitCode ?? service.signalCode;
    if (code !== null) {
      throw new Error(`Agent 服务没有启动起来，已经退出（${code}），原因见上面的输出`);
    }
    if (ok) break;
    if (Date.now() > deadline) throw new Error('Agent 服务 10 秒内没有就绪');
    await sleep(100);
  }
  // 端口可能刚好被别的程序占走，那样回答的不是 Agent 服务
  confirmOwner(port, service.pid!);

  // region create
  console.log('第一幕：界面把用户的输入交给 Agent 服务，服务立刻返回一个任务');
  const input = '[[scenario:tool-approval]] 把购物清单记成笔记：牛奶、鸡蛋、面包';
  const created = await fetch(`${base}/runs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ input }),
  });
  const { run } = (await created.json()) as { run: { id: string; status: string } };
  console.log(`  POST /v1/runs → ${created.status}，任务状态 ${run.status}`);
  // endregion create

  // region stream
  console.log('\n第二幕：界面订阅事件流；模型要调用需要确认的工具，任务停下来等用户');
  const connection = new AbortController();
  const stream = await fetch(`${base}/runs/${run.id}/events`, {
    headers,
    signal: connection.signal,
  });
  let lastSeq = 0;
  try {
    for await (const message of readSse(stream.body!)) {
      const event = JSON.parse(message.data) as AgentEvent;
      lastSeq = event.seq;
      console.log(describe(event));
      if (event.type === 'tool.approval_required') {
        // region approve
        console.log('\n第三幕：用户在界面上点了「批准」，界面把决定交给服务');
        const callId = String(event.data['call_id']);
        const decided = await fetch(`${base}/runs/${run.id}/approvals/${callId}`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ decision: 'approve' }),
        });
        console.log(`  POST /v1/runs/…/approvals/… → ${decided.status}`);
        // endregion approve
      }
      if (event.type === 'tool.completed') {
        console.log('\n第四幕：工具执行完，界面这时断线了（比如用户刷新了页面）');
        connection.abort();
      }
    }
  } catch (error) {
    if (!connection.signal.aborted) throw error;
  }
  // endregion stream

  // region offline
  // 没有任何连接时，服务照样请求模型、写入事件
  let status = '';
  let stored = 0;
  for (let i = 0; i < 100 && status !== 'completed'; i += 1) {
    await sleep(100);
    const latest = (await (await fetch(`${base}/runs/${run.id}`, { headers })).json()) as {
      run: { status: string; last_seq: number };
    };
    ({ status, last_seq: stored } = latest.run);
  }
  console.log(
    `  界面收到的最后一个序号是 ${lastSeq}；服务这边任务已 ${status}，存了 ${stored} 个事件`,
  );
  // endregion offline

  // region resume
  console.log(`\n第五幕：界面重新连上，带上 Last-Event-ID: ${lastSeq}，服务从存储里补发`);
  const resumed = await fetch(`${base}/runs/${run.id}/events`, {
    headers: { ...headers, 'Last-Event-ID': String(lastSeq) },
  });
  for await (const message of readSse(resumed.body!)) {
    console.log(describe(JSON.parse(message.data) as AgentEvent));
  }
  console.log('  终态事件之后服务关闭了连接');
  // endregion resume

  // region record
  console.log('\n第六幕：会话里留下的记录，下一次提问时作为上下文交给模型');
  const { run: final } = (await (await fetch(`${base}/runs/${run.id}`, { headers })).json()) as {
    run: { session_id: string; steps: number };
  };
  const { messages } = (await (
    await fetch(`${base}/sessions/${final.session_id}/messages`, { headers })
  ).json()) as { messages: { role: string; content: string }[] };
  for (const message of messages) console.log(`  ${message.role.padEnd(9)} ${message.content}`);
  console.log(`  这个任务请求了模型 ${final.steps} 次`);
  // endregion record
} finally {
  service.kill('SIGTERM');
  // 服务卡死时不会理会 SIGTERM，3 秒后强制结束
  const timer = setTimeout(() => service.kill('SIGKILL'), 3000);
  await exited;
  clearTimeout(timer);
  await mock.close();
  rmSync(dataDir, { recursive: true, force: true });
}
