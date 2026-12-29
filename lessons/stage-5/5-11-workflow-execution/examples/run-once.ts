// 只运行引擎，不打开页面：把样例流程跑一遍，打印每个事件。
import { createExecutors } from '../solution/src/server/nodes.ts';
import { createRuns } from '../solution/src/server/runs.ts';
import { sample } from '../solution/src/server/sample.ts';

const runs = createRuns({ executors: createExecutors(20) });
runs.publish('travel-check', JSON.stringify(sample));

const { id } = runs.start('travel-check', 1, { city: '上海', amount: 820 });
const run = await runs.settled(id);

for (const { seq, type, data } of runs.eventsAfter(id, 0)) {
  const outputs = 'outputs' in data ? `送出 ${Object.keys(data.outputs).join('、')}` : '';
  console.log([seq, type, 'node_id' in data ? data.node_id : '', outputs].join(' ').trim());
}
console.log(run.status, JSON.stringify(run.output));
