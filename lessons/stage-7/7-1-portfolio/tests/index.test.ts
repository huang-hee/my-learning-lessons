import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { test } from 'vitest';
import { citationMatches, names, type EvidenceId } from '../starter/src/evidence.ts';
import type * as Module from '../solution/src/index.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

class CheckFailure extends Error {}

function verify(condition: boolean, action: string, expected: string, actual: unknown): void {
  if (!condition) {
    const value = inspect(actual instanceof Error ? actual.message : actual, {
      customInspect: false,
      breakLength: Infinity,
      maxArrayLength: 12,
    });
    throw new CheckFailure(`发生了什么：${action}\n期望：${expected}\n实际：${value}`);
  }
}

function checkPortfolio(
  title: string,
  check: (portfolio: (typeof Module)['portfolio']) => void,
): void {
  test(title, async () => {
    try {
      const { portfolio } = (await import(join(target, 'src', 'index.ts'))) as typeof Module;
      verify(
        typeof portfolio === 'object' && portfolio !== null,
        '读取作品说明失败。',
        '用 src/index.ts 导出包含证据清单和演示路线的 portfolio 对象。',
        portfolio,
      );
      check(portfolio);
    } catch (error) {
      if (error instanceof CheckFailure) throw error;
      verify(
        false,
        `检查「${title}」时读取作品数据失败。`,
        '确保 src/index.ts 能正常运行，并能从 portfolio 读取清单和路线。',
        error,
      );
    }
  });
}

function isEvidenceList(value: unknown): value is readonly EvidenceId[] {
  return (
    Array.isArray(value) &&
    Array.from(value).every((id: unknown) => typeof id === 'string' && Object.hasOwn(names, id))
  );
}

function covers(ids: readonly EvidenceId[], required: readonly EvidenceId[]): boolean {
  return required.every((id) => ids.includes(id));
}

function sameCases(ids: readonly EvidenceId[], expected: readonly EvidenceId[]): boolean {
  return ids.length === expected.length && covers(ids, expected);
}

function readsAfterAsking(ids: readonly EvidenceId[]): boolean {
  return ids.indexOf('current') >= 0 && ids.indexOf('current') < ids.indexOf('cited');
}

checkPortfolio('标明课堂数据范围，列出的请求可定位且不重复', (portfolio) => {
  const { scope, evidence } = portfolio;
  verify(
    scope === 'classroom' &&
      isEvidenceList(evidence) &&
      evidence.length > 0 &&
      new Set(evidence).size === evidence.length,
    '打开一页说明，检查数据标签和证据清单。',
    '选择 classroom 并列出不重复的课堂记录编号。',
    { scope, evidence },
  );
});

checkPortfolio('把住宿回答和引用版本的原文放在同一份证据清单里', (portfolio) => {
  verify(
    isEvidenceList(portfolio.evidence) &&
      covers(portfolio.evidence, ['current', 'cited']) &&
      citationMatches(),
    '沿住宿回答的引用回读原文。',
    '同时列出 current 和 cited；引用区间中的原句与回答一致。',
    portfolio.evidence,
  );
});

checkPortfolio('用旧版原文对照当前住宿标准', (portfolio) => {
  verify(
    isEvidenceList(portfolio.evidence) && portfolio.evidence.includes('history'),
    '在清单中寻找旧制度样本。',
    '列出 history，让读者复核第 1 版的 500 元。',
    portfolio.evidence,
  );
});

checkPortfolio('给出缺证据、跨主题和无权限的观察记录', (portfolio) => {
  verify(
    isEvidenceList(portfolio.evidence) &&
      covers(portfolio.evidence, ['missing', 'ambiguous', 'forbidden']),
    '寻找三种不能给出住宿结论的观察记录。',
    '列出 missing、ambiguous 和 forbidden。',
    portfolio.evidence,
  );
});

checkPortfolio('实时路线覆盖说明里的证据，先提问再回读引用', (portfolio) => {
  const { live, evidence } = portfolio;
  verify(
    isEvidenceList(live) &&
      isEvidenceList(evidence) &&
      sameCases(live, evidence) &&
      readsAfterAsking(live),
    '顺着实时路线查看请求和原文。',
    '将 live 和 evidence 写成课堂记录编号的数组。实时路线演示每条证据一次，且 current 排在 cited 之前。',
    { live, evidence },
  );
});

checkPortfolio('离线路线可用同一组记录复核相同证据', (portfolio) => {
  const { fallback, evidence } = portfolio;
  verify(
    isEvidenceList(fallback) &&
      isEvidenceList(evidence) &&
      sameCases(fallback, evidence) &&
      readsAfterAsking(fallback),
    '切换到离线回看。',
    '将 fallback 写成课堂记录编号的数组，覆盖正文证据清单里的每条记录，且 current 排在 cited 之前。',
    { fallback, evidence },
  );
});
