import { LocalQueue } from '../queue.ts';
import { withQueueFile } from './temp.ts';

withQueueFile((path) => {
  new LocalQueue(path).add('寄发票');
  const accepted = new LocalQueue(path).add('寄发票');
  const { waiting } = new LocalQueue(path);
  console.log(`重启后再放一次：${accepted ? '又收下了' : '没有收'}，队列里 ${waiting.length} 个`);
  return !accepted && waiting.length === 1;
});
