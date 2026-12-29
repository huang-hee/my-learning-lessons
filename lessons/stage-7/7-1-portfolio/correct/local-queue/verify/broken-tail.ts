import { appendFileSync } from 'node:fs';
import { LocalQueue } from '../queue.ts';
import { withQueueFile } from './temp.ts';

withQueueFile((path) => {
  const before = new LocalQueue(path);
  before.add('寄发票');
  before.add('订会议室');
  appendFileSync(path, '{"op":"add","i');
  const after = new LocalQueue(path);
  after.add('买机票');
  const { waiting } = new LocalQueue(path);
  console.log(`最后一行只写了一半，前面 2 个还在，接着能放第 3 个：${waiting.join('、')}`);
  return waiting.length === 3;
});
