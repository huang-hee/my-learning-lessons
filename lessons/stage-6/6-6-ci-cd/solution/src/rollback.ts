import { rollback } from './index.ts';
import { readCurrent } from './storage.ts';

const [, , root, commit] = process.argv;
if (!root || !commit) throw new Error('需要发布目录及要恢复的完整提交 ID');
rollback(root, commit);
const policy = readCurrent(root);
console.log(`现在使用第 ${policy.version} 版，每晚 ${policy.nightlyCap} 元，提交 ${policy.commit}`);
