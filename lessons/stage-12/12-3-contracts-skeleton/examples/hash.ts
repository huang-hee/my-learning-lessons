// 同一份内容，指纹为什么会不一样。node examples/hash.ts
import { createHash } from 'node:crypto';
import { requestHash } from '../solution/src/index.ts';

const short = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 8);

// region compare
// 用户没改任何东西：第一次由网页发出，重试由桌面端发出
const web = { sessionId: 's-1', input: '导出工资汇总' };
const desktop = { projectId: null, input: '导出工资汇总\n', sessionId: 's-1' };

console.log('直接对 JSON 算：', short(JSON.stringify(web)), short(JSON.stringify(desktop)));
console.log('整理后再算：', requestHash(web).slice(0, 8), requestHash(desktop).slice(0, 8));
// endregion compare
