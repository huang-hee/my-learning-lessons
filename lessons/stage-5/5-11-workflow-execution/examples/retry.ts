// 一次失败，两次重试：哪些步骤重新执行，key 变不变，旧的运行变不变。
import { createExecutors, StepError } from '../solution/src/server/nodes.ts';
import { createRuns } from '../solution/src/server/runs.ts';
import { sample } from '../solution/src/server/sample.ts';

const executors = createExecutors(1);
const { run: findRegion } = executors.region;
const keys: string[] = [];
executors.region.run = (job) => {
  keys.push(job.key);
  if (keys.length < 3) throw new StepError('unknown_city', '地区表还没有更新');
  return findRegion(job);
};

const runs = createRuns({ executors });
runs.publish('travel-check', JSON.stringify(sample));
const first = runs.start('travel-check', 1, { city: '上海', amount: 820 });
const names = new Map<string, string>();

let id = first.id;
for (const name of ['第一次运行', '第一次重试', '第二次重试']) {
  names.set(id, name);
  const run = await runs.settled(id);
  const nodes = Object.entries(run.nodes);
  const done = nodes.filter(([, node]) => node.attempts > 0).map(([nodeId]) => nodeId);
  const reused = nodes.filter(([, node]) => node.reused).map(([nodeId]) => nodeId);
  const from = run.retry_of ? `，重试的是${names.get(run.retry_of)}` : '';
  console.log(`${name}：${run.status}${from}`);
  console.log(`  执行了 ${done.join('、')}`);
  console.log(`  沿用了 ${reused.join('、') || '没有'}`);
  if (run.status === 'failed') id = runs.retry(id).id;
}
console.log(`地区步骤拿到的 key 一共有 ${new Set(keys).size} 种`);
console.log(`第一次运行现在是 ${runs.get(first.id).status}`);
try {
  runs.retry(first.id);
} catch (error) {
  console.log(`再重试第一次运行：${(error as Error).message}`);
}
