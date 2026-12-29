// 12.2 示例：用三个函数检查归属表、对照写入、处理迟到的进度。
// pnpm lesson demo 12.2 运行参考答案；加 --mine 运行 workspace 里自己的代码。
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as MapModule from '../solution/src/context-map.ts';
import type * as Module from '../solution/src/index.ts';
import type { RunProgress } from '../solution/src/index.ts';
import { writeLog } from './write-log.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));
const load = <T>(name: string) => import(join(target, 'src', name)) as Promise<T>;
const { applyProgress, checkMap, checkWrites } = await load<typeof Module>('index.ts');
const { contextMap } = await load<typeof MapModule>('context-map.ts');

console.log('第 1 幕：归属表');
for (const { id, owns, replicas } of contextMap) {
  const copied = replicas.length === 0 ? '' : `；存着副本：${replicas.join('、')}`;
  console.log(`  ${id}：拥有 ${owns.join('、') || '（没有自己的数据）'}${copied}`);
}

console.log('\n第 2 幕：只看归属表');
const mapProblems = checkMap(contextMap);
for (const { kind, fact, services } of mapProblems) {
  console.log(
    kind === 'many_owners'
      ? `  ${fact} 有 ${services.length} 个归属方：${services.join('、')}`
      : `  ${fact} 没有归属方，${services.join('、')} 存着副本`,
  );
}
if (mapProblems.length === 0) console.log('  没有发现问题');

console.log(`\n第 3 幕：对照 ${writeLog.length} 次实际写入`);
const writeProblems = checkWrites(contextMap, writeLog);
for (const { kind, fact, service, owner, runId } of writeProblems) {
  const where = runId === '-' ? '' : `（${runId}）`;
  if (kind === 'no_owner') console.log(`  ${service} 写了 ${fact}${where}，表里没有归属方`);
  else if (kind === 'not_owner')
    console.log(`  ${service} 写了 ${fact}${where}，归属方是 ${owner}`);
  else console.log(`  ${service} 直接改了 ${fact} 的副本${where}，归属方是 ${owner}`);
}
if (writeProblems.length === 0) console.log('  没有发现问题');

console.log('\n第 4 幕：run-42 的进度乱序到达');
let progress: RunProgress = { status: 'running', lastSeq: 4 };
const arrivals: RunProgress[] = [
  { status: 'completed', lastSeq: 9 },
  { status: 'running', lastSeq: 6 },
  { status: 'failed', lastSeq: 10 },
];
for (const update of arrivals) {
  progress = applyProgress(progress, update);
  console.log(
    `  收到 ${update.status}（序号 ${update.lastSeq}），现在是 ${progress.status}（序号 ${progress.lastSeq}）`,
  );
}
