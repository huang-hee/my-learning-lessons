// 六个步骤互不相干，上限不同时要几轮才能做完。一轮的意思是：把正在执行的都做完。
import type { Values } from '../solution/src/shared/contract.ts';
import { createExecutors } from '../solution/src/server/nodes.ts';
import { createRuns } from '../solution/src/server/runs.ts';

const names = ['一', '二', '三', '四', '五', '六'];
const graph = {
  version: 2,
  nodes: names.map((id, index) => ({
    id,
    kind: 'policy',
    position: { x: index * 300, y: 0 },
    params: { documentId: id },
  })),
  edges: [],
};

for (const limit of [1, 2, 6]) {
  let waiting: ((outputs: Values) => void)[] = [];
  const executors = createExecutors();
  executors.policy.run = () => new Promise((resolve) => waiting.push(resolve));
  const runs = createRuns({ executors, limit });
  runs.publish('six', JSON.stringify(graph));
  const { id } = runs.start('six', 1, {});

  const rounds: number[] = [];
  while (waiting.length > 0) {
    const batch = waiting;
    waiting = [];
    rounds.push(batch.length);
    for (const finish of batch) finish({ citation: {} });
    await new Promise((resolve) => setTimeout(resolve));
  }
  console.log(
    `上限 ${limit}：${rounds.length} 轮，每轮 ${rounds.join('、')} 个，${runs.get(id).status}`,
  );
}
