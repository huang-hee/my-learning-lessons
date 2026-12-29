// 现成的文件：能部署的接收服务。配置见 .env.example
import { setTimeout as delay } from 'node:timers/promises';
import { readConfig } from './config.ts';
import { startServer } from './http.ts';
import { createReceiver } from './index.ts';
import { openStore } from './store.ts';
import { startWorker } from './worker.ts';

// #region service
const config = readConfig();
const db = openStore(config.inboxPath);
const now = () => Date.now();

const worker = startWorker({
  db,
  now,
  async findAffected(event) {
    await delay(config.lookupDelayMs);
    // 真实项目里在这里查答复库；示例固定返回两条
    return [`answer-${event.version}-1`, `answer-${event.version}-2`];
  },
});
const { source, secrets } = config;
const server = await startServer({
  receivers: { [source]: createReceiver({ db, source, secrets, now, wake: worker.wake }) },
  health() {
    const rows = db
      .prepare('select status, count(*) as count from inbox group by status')
      .all() as { status: string; count: number }[];
    const inbox: Record<string, number> = {};
    for (const { status, count } of rows) inbox[status] = count;
    return { inbox };
  },
  host: config.host,
  port: config.port,
});
console.log(`接收地址 ${server.origin}/webhooks/${source}`);

async function shutdown() {
  await server.close(); // 不再接新的请求
  await worker.stop(); // 把手上这一件做完，剩下的留在表里
  db.close();
}
// 用 on 不用 once：按一次 Ctrl+C，npm 会再转发一次，第二个信号不能打断收尾
let closing: Promise<void> | undefined;
const onSignal = () => void (closing ??= shutdown());
process.on('SIGTERM', onSignal);
process.on('SIGINT', onSignal);
// #endregion service
