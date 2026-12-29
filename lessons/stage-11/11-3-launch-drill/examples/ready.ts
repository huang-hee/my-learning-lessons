// 进程活着和能接业务是两回事：v2 要预热 1.5 秒
import { setTimeout as sleep } from 'node:timers/promises';
import { call } from '../solution/src/lab/http.ts';
import { createLab } from '../solution/src/lab/lab.ts';

// region cutover
async function cutover(waitForReady: boolean): Promise<void> {
  const lab = await createLab({ stable: 'v1', candidate: 'v2', warmupMs: 1500 });
  try {
    await lab.start('v2');
    const base = lab.directUrl('v2');
    const [health, ready] = await Promise.all([call(`${base}/healthz`), call(`${base}/readyz`)]);
    console.log(`  刚启动：/healthz ${health.status}，/readyz ${ready.status}`);
    if (waitForReady) await lab.waitReady('v2', 5000);
    lab.setPercent(100);
    let failed = 0;
    for (let index = 0; index < 20; index += 1) {
      const reply = await call(`${lab.url}/v1/replies`, { method: 'POST', session: `s-${index}` });
      if (!reply.completed) failed += 1;
      await sleep(5);
    }
    console.log(`  切过去以后发 20 个请求，失败 ${failed} 个`);
  } finally {
    await lab.close();
  }
}
// endregion cutover

console.log('端口一打开就切：');
await cutover(false);
console.log('等 /readyz 返回 200 再切：');
await cutover(true);
