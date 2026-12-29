import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalQueue } from '../queue.ts';

const queue = new LocalQueue(join(mkdtempSync(join(tmpdir(), 'local-queue-')), 'queue.jsonl'));
queue.add('寄发票');
queue.add('订会议室');
queue.done('寄发票');
console.log(`队列已就绪，还剩：${queue.waiting.join('、')}`);
