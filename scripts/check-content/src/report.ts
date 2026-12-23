import type { CheckIssue, CheckResult } from './types.ts';

/** 警告按文件汇总：每个文件一行，写它不达标的规则和条数，不逐条铺开 */
function summarizeWarnings(warnings: readonly CheckIssue[]): string[] {
  const rulesByFile = new Map<string, Map<string, number>>();
  for (const { location, message } of warnings) {
    const file = location.replace(/:\d+$/, '').replace(/\/assets\/[^/]+$/, '/index.mdx');
    const rule = /^【([^】]+)】/.exec(message)?.[1] ?? message;
    const rules = rulesByFile.get(file) ?? new Map<string, number>();
    rules.set(rule, (rules.get(rule) ?? 0) + 1);
    rulesByFile.set(file, rules);
  }
  return [...rulesByFile].map(
    ([file, rules]) =>
      `${file}：${[...rules].map(([rule, count]) => (count > 1 ? `${rule}（${count} 处）` : rule)).join('、')}`,
  );
}

/** 打印检查结果，返回没通过的项数。警告不算没通过。 */
export function printResults(results: readonly CheckResult[], title: string): number {
  let failed = 0;
  for (const { name, issues, warnings = [], skipped, nothingToCheck } of results) {
    if (skipped === true) {
      console.log(`[跳过] ${name}`);
      continue;
    }
    if (nothingToCheck !== undefined) {
      console.log(`[无内容] ${name}：${nothingToCheck}`);
      continue;
    }
    if (warnings.length > 0) {
      const files = summarizeWarnings(warnings);
      console.log(`[警告] ${name}（豁免清单里还有 ${files.length} 节课没达标，不算失败）`);
      for (const line of files) console.log(`  - ${line}`);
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
