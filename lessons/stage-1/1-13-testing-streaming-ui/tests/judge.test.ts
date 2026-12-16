import { join } from 'node:path';
import { beforeAll, test } from 'vitest';
import {
  caughtBy,
  CORRECT,
  runLearnerTests,
  validCases,
  type CaseOutcome,
  type RunReport,
} from '../dev/learner-runner.ts';
import { MUTANTS } from '../dev/mutants.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');

/**
 * 这节课判的是学习者写的测试：先在正确的实现上跑，再在 6 个各错一处的实现上各跑一遍。
 * 要启动一次 Vitest、跑 7 份 jsdom，整节判题要几秒钟。
 */
let report: RunReport;
beforeAll(async () => {
  report = await runLearnerTests(target);
}, 90_000);

/** 没满足时抛出「说明 / 期望 / 实际」三段，判题输出按这个格式拆开显示 */
function fail(message: string, expected: string, actual: string): never {
  throw new Error([message, `期望：${expected}`, `实际：${actual}`].join('\n'));
}

function firstLine(text: string | undefined): string {
  return (text ?? '').split('\n')[0]!.trim();
}

/**
 * 测试文件加载失败的报错。语法错误的原文很长，带着临时目录的路径和画出来的箭头，
 * 只留「文件:行:列 原因：那一行代码」
 */
function loadError(text: string | undefined): string {
  const raw = text ?? '';
  const reason = /\[[A-Z_]+\] .*/.exec(raw)?.[0];
  const location = /\/[a-z-]+\/(src\/[^\s\]]+:\d+:\d+)/.exec(raw)?.[1];
  const code = /^\s*\d+ │ (.*)$/m.exec(raw)?.[1]?.trim();
  if (reason !== undefined && location !== undefined) {
    return `${location} ${reason}${code === undefined ? '' : `：${code}`}`;
  }
  // 其他加载错误（如导入的文件不存在）：去掉临时目录，只留学习者目录下的路径
  return firstLine(raw.replace(/^Transform failed with \d+ errors?:\s*/, ''))
    .replace(/\S*\/(?:correct|[a-z-]+)\/(src\/\S+)/g, '$1')
    .slice(0, 300);
}

/** 卡住的测试：开始了但没有结束，被强制结束时停在这里 */
function hungCases(): CaseOutcome[] {
  return [...report.outcomes.values()].flatMap((outcome) =>
    [...outcome.cases.values()].filter((item) => item.state === 'started'),
  );
}

/**
 * 测试在正确实现上失败的原因，换成能照着改的话。同一种原因只说一遍，后面列出受影响的测试，
 * 不然 5 个测试都开了假时钟时，同一段话要重复 5 遍
 */
function explainFailures(failed: readonly CaseOutcome[]): string {
  const names = (items: readonly CaseOutcome[]) =>
    items.map((item) => `「${item.name}」`).join('、');
  const timedOut = failed.filter((item) => /Test timed out/.test(firstLine(item.error)));
  const leftover = failed.filter((item) => /Found multiple elements/.test(firstLine(item.error)));
  const others = failed.filter((item) => !timedOut.includes(item) && !leftover.includes(item));
  const parts: string[] = [];
  if (timedOut.length > 0) {
    parts.push(
      `超过 5 秒没有结束，在等一个不会出现的结果。常见原因：假服务没发出要等的那一片；开了假时钟，findBy、waitFor 和 user-event 里的计时器都不走了。涉及：${names(timedOut)}`,
    );
  }
  if (leftover.length > 0) {
    parts.push(
      `页面上找到了不止一个要找的元素：上一个测试渲染的页面没有清掉。课程的配置没开 Vitest 的 globals，Testing Library 不会自动清理，文件里要保留 afterEach(cleanup)。涉及：${names(leftover)}`,
    );
  }
  for (const item of others) {
    // 断言库的英文前缀对学习者没用，去掉后只留「expected … to …」
    parts.push(
      `「${item.name}」测试本身写得不对：${firstLine(item.error).replace(/^AssertionError: /, '')}`,
    );
  }
  return parts.join('；');
}

/** 正确实现上有测试没通过、没跑完或没能加载时，各条「能发现」统一先指回第一条 */
const FIX_CORRECT_FIRST =
  '先满足「测试在正确的实现上全部通过」：测试在正确的实现上就失败（或没能跑完），换上错误的实现时它的失败说明不了什么；只有在正确的实现上通过、在错误的实现上失败的测试，才算发现了错误';

function correctRunHasProblems(): boolean {
  const correct = report.outcomes.get(CORRECT.id);
  return (
    report.kind !== 'finished' ||
    correct === undefined ||
    correct.moduleErrors.length > 0 ||
    [...correct.cases.values()].some((item) => item.state === 'failed')
  );
}

test('测试在正确的实现上全部通过', () => {
  if (report.kind === 'timeout') {
    const hung = hungCases().map((item) => `「${item.name}」`);
    fail(
      `测试运行超过 ${report.timeoutMs / 1000} 秒还没结束，已强制结束。常见原因是用 while 循环等页面变化：循环一直占着线程，页面永远等不到更新，要用 findBy 或 waitFor 等。${hung.length > 0 ? `卡在：${[...new Set(hung)].join('、')}` : ''}`,
      `几秒内跑完`,
      `超过 ${report.timeoutMs / 1000} 秒`,
    );
  }
  if (report.kind === 'crashed') {
    fail(
      '测试工具没能跑完，下面是它最后的输出',
      '测试正常跑完',
      firstLine(report.output.trim().split('\n').slice(-5).join(' ')),
    );
  }
  const correct = report.outcomes.get(CORRECT.id)!;
  if (correct.moduleErrors.length > 0) {
    fail(
      '测试文件没能运行：多半是语法错误，或者导入的文件、名字写错了',
      '测试文件能加载',
      loadError(correct.moduleErrors[0]),
    );
  }
  const cases = [...correct.cases.values()];
  const ran = cases.filter((item) => item.state === 'passed' || item.state === 'failed');
  if (ran.length === 0) {
    fail(
      '还没有可以运行的测试：test.todo 只是占位，不会运行。把它改成 test，写上测试内容',
      '至少一个测试',
      cases.length === 0 ? '没有测试' : `${cases.length} 个测试都没有运行（todo 或 skip）`,
    );
  }
  const failed = ran.filter((item) => item.state === 'failed');
  if (failed.length > 0) {
    fail(
      `这一份是正确的实现，测试在它上面失败，说明测试本身有问题，换上错误的实现时它的失败也就说明不了什么。${explainFailures(failed)}`,
      '全部通过',
      `${ran.length} 个测试中 ${failed.length} 个失败`,
    );
  }
});

for (const mutant of MUTANTS) {
  test(`能发现：${mutant.bug}`, () => {
    const valid = [...validCases(report).values()];
    if (valid.length > 0 && caughtBy(report, mutant.id).length > 0) return;
    if (valid.length === 0 || correctRunHasProblems()) {
      fail(FIX_CORRECT_FIRST, '测试在正确的实现上全部通过', '还没有');
    }

    const silent = valid
      .filter((item) => item.assertionCalls === 0)
      .map((item) => `「${item.name}」`);
    fail(
      [
        `换上一个有错误的实现：${mutant.bug}。用户会看到：${mutant.symptom}。`,
        `你的测试全都通过了，没有发现它。${mutant.hint}。`,
        silent.length > 0
          ? `另外，${silent.join('、')}没有调用过 expect，在任何实现上都会通过。`
          : '',
      ].join(''),
      '至少一个测试在这个实现上失败',
      `全部 ${valid.length} 个测试都通过了`,
    );
  });
}
