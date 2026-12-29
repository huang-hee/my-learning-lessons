import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Lab } from '../types.ts';
import { call } from './http.ts';
import { Proxy } from './proxy.ts';
import type { Control } from './service.ts';

export interface LabOptions {
  stable: string;
  candidate: string;
  /** 每秒发几个请求，0 表示不自动发 */
  perSecond?: number;
  sessions?: number;
  warmupMs?: number;
}

export interface LocalLab extends Lab {
  /** 用户看到的入口 */
  url: string;
  /** 直接访问某个版本，绕过代理 */
  directUrl(version: string): string;
  /** 用户这一头看到的结果 */
  clients: { sent: number; failed: number };
  close(): Promise<void>;
}

const serviceFile = join(import.meta.dirname, 'service.ts');

export async function createLab(options: LabOptions): Promise<LocalLab> {
  const { stable, candidate, perSecond = 0, sessions = 200, warmupMs = 300 } = options;
  const proxy = new Proxy(stable, candidate);
  const url = await proxy.listen();
  const running = new Map<string, { child: ChildProcess; url: string }>();
  const clients = { sent: 0, failed: 0 };

  // region start
  async function start(version: string): Promise<void> {
    const child = fork(serviceFile, {
      env: { ...process.env, VERSION: version, WARMUP_MS: String(warmupMs) },
    });
    // 端口由子进程自己报上来，不会连到别的程序
    const port = await new Promise<number>((resolve, reject) => {
      child.once('message', (message: { port: number }) => resolve(message.port));
      child.once('exit', (code) => reject(new Error(`${version} 没有启动，退出码 ${code}`)));
      child.once('error', reject);
    });
    running.set(version, { child, url: `http://127.0.0.1:${port}` });
    proxy.register(version, port);
  }

  async function waitReady(version: string, timeoutMs: number): Promise<boolean> {
    const deadline = performance.now() + timeoutMs;
    for (;;) {
      const left = deadline - performance.now();
      if (left <= 0) return false;
      // 接了连接却一直不回应时，也只等到 deadline
      const { status } = await call(`${directUrl(version)}/readyz`, { timeoutMs: left });
      if (status === 200) return true;
      await sleep(50);
    }
  }
  // endregion start

  function directUrl(version: string): string {
    const service = running.get(version);
    if (service === undefined) throw new Error(`${version} 还没有启动`);
    return service.url;
  }

  // region stop
  async function stop(version: string): Promise<void> {
    const child = running.get(version)?.child;
    if (child === undefined || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    if (child.connected) child.send({ type: 'drain' } satisfies Control);
    const kill = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(kill);
  }
  // endregion stop

  // region load
  const inFlight = new Set<Promise<void>>();
  async function sendOne(): Promise<void> {
    const session = `s-${clients.sent % sessions}`;
    clients.sent += 1;
    const reply = await call(`${url}/v1/replies`, { method: 'POST', session });
    if (!reply.completed) clients.failed += 1;
  }
  let timer: NodeJS.Timeout | undefined;
  function startLoad(): void {
    timer = setInterval(() => {
      const one = sendOne().finally(() => inFlight.delete(one));
      inFlight.add(one);
    }, 1000 / perSecond);
  }
  // endregion load

  async function close(): Promise<void> {
    clearInterval(timer);
    await Promise.all(inFlight);
    await Promise.all([...running.keys()].map(stop));
    await proxy.close();
  }

  try {
    await start(stable);
    if (!(await waitReady(stable, 10_000))) throw new Error(`${stable} 没有就绪`);
    if (perSecond > 0) startLoad();
  } catch (error) {
    await close();
    throw error;
  }

  return {
    url,
    clients,
    directUrl,
    now: () => Date.now(),
    sleep: async (ms) => void (await sleep(ms)),
    start,
    waitReady,
    setPercent: (percent) => proxy.setPercent(percent),
    inject: (version, fault) =>
      void running.get(version)?.child.send({ type: 'fault', fault } satisfies Control),
    samples: () => proxy.samples,
    stop,
    close,
  };
}
