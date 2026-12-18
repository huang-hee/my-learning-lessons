import { setTimeout as delay } from 'node:timers/promises';
import { collectEvidence, type EvidenceJob } from './index.ts';

const jobs: EvidenceJob<string>[] = [
  async () => {
    console.log('开始：travel 第 2 版');
    await delay(10);
    return '每晚 650 元';
  },
  () => {
    console.log('开始：finance 同名文档');
    throw new Error('当前身份无权限');
  },
  () => {
    console.log('开始：travel 第 1 版');
    return '每晚 500 元';
  },
];

console.log('第 1 幕：并发上限为 2，查询各自结算');
const results = await collectEvidence(jobs, 2);

console.log('第 2 幕：按提交顺序交给核对员');
for (const [index, result] of results.entries()) {
  const detail = result.status === 'fulfilled' ? result.value : (result.reason as Error).message;
  console.log(`${index + 1} ${result.status} ${detail}`);
}
