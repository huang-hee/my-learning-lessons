import { LocalQueue } from '../queue.ts';
import { withQueueFile } from './temp.ts';

withQueueFile((path) => {
  const before = new LocalQueue(path);
  for (let index = 0; index < 50; index += 1) before.add(`任务 ${index}`);
  for (let index = 0; index < 20; index += 1) before.done(`任务 ${index}`);
  const { waiting } = new LocalQueue(path);
  console.log(`放进 50 个，做完 20 个，重新打开后剩 ${waiting.length} 个`);
  return waiting.length === 30 && waiting[0] === '任务 20';
});
