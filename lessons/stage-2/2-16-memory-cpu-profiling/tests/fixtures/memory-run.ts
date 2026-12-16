// 在固定堆上限的子进程里：热身、处理 N 次、再处理 N 次，每轮之后强制回收并记下 heapUsed。
// 每次请求打开的都是固定一小批消息里的一条：缓存的上限由「渲染缓存」那条单独检查，
// 这里只看随请求累积的东西（比如监听器），有上限的缓存不管怎么淘汰、上限多大都不影响结果。
// 用法：node --expose-gc --max-old-space-size=192 memory-run.ts <被测代码目录>
import { join } from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import type * as ModelModule from '../../solution/src/fake-model.ts';
import type * as RenderModule from '../../solution/src/render.ts';
import type * as ReplyModule from '../../solution/src/reply.ts';
import type * as SettingsModule from '../../solution/src/settings.ts';

const dir = join(process.argv[2]!, 'src');
const { renderMessage } = (await import(join(dir, 'render.ts'))) as typeof RenderModule;
const { streamReply } = (await import(join(dir, 'reply.ts'))) as typeof ReplyModule;
const { settings } = (await import(join(dir, 'settings.ts'))) as typeof SettingsModule;
const { createFakeModel } = (await import(join(dir, 'fake-model.ts'))) as typeof ModelModule;

const gc = (globalThis as { gc?: () => void }).gc!;
const model = createFakeModel();
let next = 0;

/** 反复打开的消息条数，比任何合理的缓存上限都小 */
const BATCH = 20;

async function requests(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    renderMessage(`msg_${500_000 + (next % BATCH)}`);
    next += 1;
    for await (const chunk of streamReply(`ses_${i}`, '你好', model)) void chunk; // 读完整轮
  }
}

async function settled(): Promise<number> {
  for (let i = 0; i < 4; i += 1) {
    gc();
    await tick();
  }
  return process.memoryUsage().heapUsed;
}

const N = 1000;
await requests(500); // 热身：这批消息进了缓存、代码编译好
const heap = [await settled()];
await requests(N);
heap.push(await settled());
await requests(N);
heap.push(await settled());
console.log(JSON.stringify({ heap, listeners: settings.listenerCount('change') }));
