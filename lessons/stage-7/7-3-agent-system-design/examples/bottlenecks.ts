/** 知识库问答：把每一种会用完的东西都算一遍，再按用掉的比例排序 */
import { BRIEF, FOLLOW_UP } from '../solution/src/brief.ts';
import type { Scale } from '../solution/src/schema.ts';

// #region capacity
/** 手上有多少，全是为了算题做的假设 */
const HAVE = {
  专员: 5 * 100, // 5 个人，一人一天处理 100 条
  模型配额: 1_500_000, // 每分钟 token
  执行进程: 2 * 50, // 2 个进程，各能同时等 50 个请求
  向量内存: 64e9, // 字节
  数据库写入: 2000, // 每秒行数
  出口带宽: 12.5e6, // 100 Mbps，每秒字节数
};
const ROWS_PER_QUESTION = 15;
const BYTES_PER_ANSWER = 30_000;

function needs(scale: Scale, handOffShare: number): typeof HAVE {
  const perDay = scale.employees * scale.questionsPerDay;
  const peak = (perDay / (scale.workHours * 3600)) * scale.peakFactor;
  return {
    专员: perDay * handOffShare,
    模型配额: peak * 60 * (scale.inputTokens + scale.outputTokens),
    执行进程: peak * scale.secondsPerQuestion,
    向量内存:
      scale.documents * scale.chunksPerDocument * scale.dimensions * scale.bytesPerDimension,
    数据库写入: peak * ROWS_PER_QUESTION,
    出口带宽: peak * BYTES_PER_ANSWER,
  };
}
// #endregion capacity

function print(title: string, scale: Scale, handOffShare: number): void {
  const used = Object.entries(needs(scale, handOffShare))
    .map(([name, need]) => ({ name, share: need / HAVE[name as keyof typeof HAVE] }))
    .sort((a, b) => b.share - a.share)
    .map(({ name, share }) => `${name} ${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`);
  console.log(`${title}\n  ${used.join('，')}`);
}

print('3000 人，一成转人工', BRIEF, 0.1);
print('3000 人，百分之一转人工', BRIEF, 0.01);
print('集团 4 万人，百分之一转人工', FOLLOW_UP, 0.01);
