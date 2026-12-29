// 四种故障，健康检查和用户各看到什么
import { call } from '../solution/src/lab/http.ts';
import { createLab } from '../solution/src/lab/lab.ts';
import type { Fault } from '../solution/src/types.ts';

const shown = (status: number) => (status === 0 ? '连不上' : String(status));

// region probe
async function probe(fault: Fault | null): Promise<string> {
  const lab = await createLab({ stable: 'v1', candidate: 'v2' });
  try {
    await lab.start('v2');
    await lab.waitReady('v2', 5000);
    lab.setPercent(100);
    if (fault !== null) lab.inject('v2', fault);
    // 等故障生效
    await lab.sleep(100);
    const health = await call(`${lab.directUrl('v2')}/healthz`);
    const reply = await call(`${lab.url}/v1/replies`, { method: 'POST', session: 's-1' });
    const slow = reply.ttftMs !== null && reply.ttftMs > 1000 ? '超过 1 秒' : '正常';
    return [
      `/healthz ${shown(health.status)}`,
      `状态码 ${reply.status}`,
      `首字${reply.completed ? slow : '不算'}`,
      reply.completed ? '回复完整' : '没有完整回复',
    ].join('，');
  } finally {
    await lab.close();
  }
}
// endregion probe

for (const fault of [null, 'errors', 'slow', 'cut', 'exit'] as const) {
  console.log(`${fault ?? '没有故障'}：${await probe(fault)}`);
}
