/** 核对额外要求的检查分得清对错：参考答案还没写额外要求，应该报出来；写好的那两份应该全过。 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  type Finding,
  followChanges,
  mergeNotices,
  pauseHidden,
  respectLimit,
} from '../solution/src/extra.ts';

type Feed = typeof import('../solution/src/run-feed.ts');
type Sync = typeof import('../solution/src/sync.ts');

const load = async (dir: string): Promise<Feed & Sync> => {
  const at = (name: string): string => new URL(`../${dir}/src/${name}`, import.meta.url).href;
  return {
    ...((await import(at('run-feed.ts'))) as Feed),
    ...((await import(at('sync.ts'))) as Sync),
  };
};

const bare = await load('solution');
const checks: [string, string, (code: Feed & Sync) => Finding[] | Promise<Finding[]>][] = [
  ['前端 B 套', 'correct/extra-b', (code) => mergeNotices(code.RunFeed)],
  ['前端 C 套', 'correct/extra-c', (code) => pauseHidden(code.RunFeed)],
  ['FDE B 套', 'correct/extra-b', (code) => respectLimit(code.syncTickets)],
  ['FDE C 套', 'correct/extra-c', (code) => followChanges(code.syncTickets)],
];
for (const [title, dir, check] of checks) {
  const before = await check(bare);
  assert.ok(
    before.some(({ ok }) => !ok),
    `${title}：还没写额外要求，却都显示做到了`,
  );
  const failed = (await check(await load(dir))).filter(({ ok }) => !ok);
  assert.deepEqual(failed, [], `${title}：写好的那份没有全过`);
}

/** C 套写好的那份，把第一处 from 换成 to。 */
const change = async (name: string, from: string, to: string): Promise<string> => {
  const url = new URL(`../correct/extra-c/src/${name}`, import.meta.url);
  const source = await readFile(url, 'utf8');
  assert.ok(source.includes(from), `${name} 里没有「${from}」`);
  return source.replace(from, to);
};
const folder = await mkdtemp(join(tmpdir(), 'extras-'));
try {
  // 后台断开以后，再装面板、再换任务又连上了，要报得出来
  const feedFile = join(folder, 'run-feed.ts');
  await writeFile(feedFile, await change('run-feed.ts', 'if (this.paused) return;', ''));
  const { RunFeed } = (await import(pathToFileURL(feedFile).href)) as Feed;
  const leaked = pauseHidden(RunFeed).filter(({ ok }) => !ok);
  assert.equal(leaked.length, 1, '前端 C 套：在后台又连上，应该只有这一项报出来');

  // 只在当晚有新工单时才回头重读，没有新工单的那一晚就漏了，要报得出来
  const syncFile = join(folder, 'sync.ts');
  await writeFile(syncFile, await change('sync.ts', 'if (!last) break;', 'if (!last) return;'));
  const { syncTickets } = (await import(pathToFileURL(syncFile).href)) as Sync;
  const missed = (await followChanges(syncTickets)).filter(({ ok }) => !ok);
  assert.equal(missed.length, 1, 'FDE C 套：没有新工单的晚上不回头重读，应该只有这一项报出来');
} finally {
  await rm(folder, { recursive: true });
}
console.log(`额外要求的核对分得清对错：${checks.length} 项`);
