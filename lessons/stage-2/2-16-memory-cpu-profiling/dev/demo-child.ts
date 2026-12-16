// 示例的子进程：用被测代码处理请求，按父进程的指令量内存、拍堆快照。
// 父进程发来一行 JSON：{"run": 次数} 处理请求；{"measure": true} 回收后报告内存；{"snapshot": 文件} 拍快照。
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setImmediate as tick } from 'node:timers/promises';
import { writeHeapSnapshot } from 'node:v8';
import type * as ModelModule from '../solution/src/fake-model.ts';
import type * as RenderModule from '../solution/src/render.ts';
import type * as ReplyModule from '../solution/src/reply.ts';
import type * as SettingsModule from '../solution/src/settings.ts';

const dir = join(process.argv[2]!, 'src');
const { renderMessage } = (await import(join(dir, 'render.ts'))) as typeof RenderModule;
const { streamReply } = (await import(join(dir, 'reply.ts'))) as typeof ReplyModule;
const { settings } = (await import(join(dir, 'settings.ts'))) as typeof SettingsModule;
const { createFakeModel } = (await import(join(dir, 'fake-model.ts'))) as typeof ModelModule;
const gc = (globalThis as { gc?: () => void }).gc!;
const model = createFakeModel();
let next = 0;

for await (const line of createInterface({ input: process.stdin })) {
  const command = JSON.parse(line) as { run?: number; measure?: boolean; snapshot?: string };
  if (command.run !== undefined) {
    for (let i = 0; i < command.run; i += 1) {
      renderMessage(`msg_${next++}`);
      for await (const chunk of streamReply(`ses_${i}`, '你好', model)) void chunk; // 读完整轮
    }
    console.log(JSON.stringify({ done: true }));
  } else if (command.measure === true) {
    const raw = process.memoryUsage().heapUsed;
    for (let i = 0; i < 4; i += 1) {
      gc();
      await tick();
    }
    const { heapUsed, rss } = process.memoryUsage();
    console.log(
      JSON.stringify({ raw, heapUsed, rss, listeners: settings.listenerCount('change') }),
    );
  } else if (command.snapshot !== undefined) {
    console.log(JSON.stringify({ file: writeHeapSnapshot(command.snapshot) }));
  }
}
