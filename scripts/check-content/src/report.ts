import type { CheckResult } from './types.ts';

/** 打印检查结果，返回没通过的项数。 */
export function printResults(results: readonly CheckResult[], title: string): number {
  let failed = 0;
  for (const { name, issues, skipped, nothingToCheck } of results) {
    if (skipped === true) {
      console.log(`[跳过] ${name}`);
      continue;
    }
    if (nothingToCheck !== undefined) {
      console.log(`[无内容] ${name}：${nothingToCheck}`);
      continue;
    }
    if (issues.length === 0) {
      console.log(`[通过] ${name}`);
      continue;
    }
    failed += 1;
    console.log(`[失败] ${name}（${issues.length} 个问题）`);
    for (const issue of issues) console.log(`  - ${issue.location}：${issue.message}`);
  }
  console.log(failed === 0 ? `\n${title}全部通过` : `\n${title}有 ${failed} 项未通过`);
  return failed;
}
