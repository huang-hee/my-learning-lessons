import { fork } from 'node:child_process';
import { once } from 'node:events';
import { get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import type { EventLog as Log } from '../starter/src/event-log.ts';
import type { createRelay as Relay } from '../starter/src/relay.ts';

const lesson = join(import.meta.dirname, '..');
const EVENTS = 1000;

// #region measure
/** 一个客户端连上以后一个字节都不读，再产生 EVENTS 条、每条两万字的事件，看进程多用了多少内存 */
async function measure(project: string): Promise<number> {
  const { EventLog } = (await import(join(project, 'src/event-log.ts'))) as {
    EventLog: typeof Log;
  };
  const { createRelay } = (await import(join(project, 'src/relay.ts'))) as {
    createRelay: typeof Relay;
  };
  const log = new EventLog(100);
  const server = createRelay(log);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const client = get(`http://127.0.0.1:${port}/events`);
  await once(client, 'response');

  const used = async () => {
    for (let round = 0; round < 3; round += 1) {
      globalThis.gc?.();
      await turn();
    }
    const { heapUsed, external } = process.memoryUsage();
    return heapUsed + external;
  };
  // 每条都是独立的两万个汉字：repeat 拼出来的字符串会共用内存，要转一次才真的占地方
  const text = (index: number) => Buffer.from(`${index}`.padEnd(20_000, '字')).toString();
  const before = await used();
  for (let index = 0; index < EVENTS; index += 1) {
    log.append(text(index));
    if (index % 10 === 0) await turn();
  }
  return ((await used()) - before) / 1024 / 1024;
}
// #endregion measure

const project = process.argv[2];
if (project === undefined) {
  for (const [name, dir] of [
    ['一直往连接里写', 'starter'],
    ['每条连接自己记位置', 'solution'],
  ] as const) {
    const child = fork(import.meta.filename, [join(lesson, dir)], { execArgv: ['--expose-gc'] });
    const [megabytes] = (await once(child, 'message')) as [number];
    console.log(`${name}：${EVENTS} 条之后多用了 ${megabytes.toFixed(1)} MB`);
  }
} else {
  const megabytes = await measure(project);
  process.send?.(megabytes, () => process.exit());
}
