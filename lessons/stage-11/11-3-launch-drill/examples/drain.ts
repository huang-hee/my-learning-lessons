// 停旧版本时，手上还有一个没说完的回复
import { setTimeout as sleep } from 'node:timers/promises';
import { call, type Reply } from '../solution/src/lab/http.ts';
import { createLab, type LocalLab } from '../solution/src/lab/lab.ts';

// region stop
async function stopWhileReplying(stop: (lab: LocalLab) => unknown): Promise<Reply> {
  const lab = await createLab({ stable: 'v1', candidate: 'v2' });
  try {
    const reply = call(`${lab.url}/v1/replies`, { method: 'POST', session: 's-1' });
    await sleep(60); // 回复已经开始，还没说完
    await stop(lab);
    return await reply;
  } finally {
    await lab.close();
  }
}
// endregion stop

const words = (reply: Reply) =>
  [...reply.text.matchAll(/"text":"([^"]+)"/g)].map((match) => match[1]).join(' ');

const killed = await stopWhileReplying((lab) => lab.inject('v1', 'exit'));
console.log(`直接结束进程：状态码 ${killed.status}，读到完整回复 ${killed.completed}`);
const drained = await stopWhileReplying((lab) => lab.stop('v1'));
console.log(`先排空再退出：状态码 ${drained.status}，读到完整回复 ${drained.completed}`);
console.log(`  内容：${words(drained)}`);
