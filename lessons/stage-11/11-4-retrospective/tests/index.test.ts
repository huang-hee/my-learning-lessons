import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { test } from 'vitest';
import type * as Module from '../solution/src/index.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
class CheckFailure extends Error {}
function verify(condition: boolean, action: string, expected: string, actual: unknown): void {
  if (!condition)
    throw new CheckFailure(
      `发生了什么：${action}\n期望：${expected}\n实际：${inspect(actual, { breakLength: Infinity })}`,
    );
}
async function load(): Promise<typeof Module> {
  return (await import(join(target, 'src', 'index.ts'))) as typeof Module;
}
function check(title: string, run: (module: typeof Module) => void): void {
  test(title, async () => {
    try {
      run(await load());
    } catch (error) {
      if (error instanceof CheckFailure) throw error;
      verify(
        false,
        `检查「${title}」时读取复盘计划失败。`,
        'src/index.ts 可以导出完整计划。',
        error,
      );
    }
  });
}
check('写出复盘标题和有边界的范围', ({ plan }) =>
  verify(
    plan.title.length >= 6 && plan.scope.length >= 20 && /未覆盖|课堂|本机/.test(plan.scope),
    '读取复盘范围。',
    '标题清楚，范围说明课堂证据和未覆盖边界。',
    plan,
  ),
);
check('记录至少两项取舍和依据', ({ plan }) =>
  verify(
    plan.decisions.length >= 2 &&
      plan.decisions.every((item) => item.question && item.choice && item.reason && item.evidence),
    '读取技术取舍。',
    '每项取舍都有问题、选择、原因和证据来源。',
    plan.decisions,
  ),
);
check('把已验证和未验证主张分开', ({ plan }) =>
  verify(
    plan.evidence.some((item) => item.status === 'verified') &&
      plan.evidence.some((item) => item.status === 'unverified'),
    '读取证据状态。',
    '同时列出 verified 和 unverified 记录。',
    plan.evidence,
  ),
);
check('让证据来源能回到前面课程产物', ({ plan }) =>
  verify(
    plan.evidence.some((item) => /2\.19|3\.18|8\.17|9\.19/.test(item.source)) &&
      plan.decisions.some((item) => /4\.20|11\.2/.test(item.evidence)),
    '回读证据来源。',
    '引用前面课程和当前总装课程的具体产物。',
    plan,
  ),
);
check('每个风险都有下一步缓解办法', ({ plan }) =>
  verify(
    plan.risks.length >= 2 &&
      plan.risks.every((item) => item.risk.length >= 8 && item.mitigation.length >= 8),
    '读取风险清单。',
    '每项风险都有可执行缓解办法。',
    plan.risks,
  ),
);
check('下一步计划包含可执行任务', ({ plan }) =>
  verify(
    plan.nextSteps.length >= 3 && plan.nextSteps.every((item) => item.length >= 8),
    '读取下一步计划。',
    '列出至少三项具体后续任务。',
    plan.nextSteps,
  ),
);
check('完整计划通过结构校验', ({ plan, isCompletePlan }) =>
  verify(isCompletePlan(plan), '运行计划校验器。', '完整计划返回 true。', plan),
);
