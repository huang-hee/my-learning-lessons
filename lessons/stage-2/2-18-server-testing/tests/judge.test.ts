import { join } from 'node:path';
import { afterAll, beforeAll, test } from 'vitest';
import {
  SERVICE_HOOK_TIMEOUT_MS,
  startPostgres,
  type PostgresService,
} from '@mll/lesson-kit/services';
import {
  CORRECT,
  failedIn,
  REVERSED,
  runLearnerTests,
  SHUFFLED,
  validCases,
  type CaseOutcome,
  type RunReport,
} from '../dev/learner-runner.ts';
import { MUTANT_GROUPS, MUTANTS } from '../dev/mutants.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');

/** 学习者的测试最多跑多久：本机几秒，CPU 占满、只有一个工作线程时十秒左右，线上机器慢几倍，留足余量 */
const RUN_TIMEOUT_MS = 120_000;

/**
 * 这节课判的是学习者写的测试：在正确的实现和 8 个各错一处的实现上各跑一遍，
 * 再在正确的实现上倒序、打乱顺序各跑一遍。PostgreSQL 只起这一个，学习者的每个测试文件在上面建自己的库。
 */
let postgres: PostgresService | undefined;
let report: RunReport;
beforeAll(async () => {
  postgres = await startPostgres();
  report = await runLearnerTests(target, { databaseUrl: postgres.url, timeoutMs: RUN_TIMEOUT_MS });
}, SERVICE_HOOK_TIMEOUT_MS + RUN_TIMEOUT_MS);

afterAll(async () => {
  await postgres?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

/** 没满足时抛出「说明 / 期望 / 实际」三段，判题输出按这个格式拆开显示 */
function fail(message: string, expected: string, actual: string): never {
  throw new Error([message, `期望：${expected}`, `实际：${actual}`].join('\n'));
}

function firstLine(text: string | undefined): string {
  return (text ?? '').split('\n')[0]!.trim();
}

/**
 * 测试文件没能运行的原因。语法错误的原文很长，带着临时目录和画出来的箭头，
 * 只留「文件:行:列 原因：那一行代码」；其他错误只留第一行
 */
function loadError(text: string | undefined): string {
  const raw = text ?? '';
  const reason = /\[[A-Z_]+\] .*/.exec(raw)?.[0];
  const location = /r[0-9a-f]{12}\/(\S+:\d+:\d+)/.exec(raw)?.[1];
  const code = /^\s*\d+ │ (.*)$/m.exec(raw)?.[1]?.trim();
  if (reason !== undefined && location !== undefined) {
    return `${location} ${reason}${code === undefined ? '' : `：${code}`}`;
  }
  return shortPaths(firstLine(raw));
}

/** 去掉临时目录：只留学习者目录下的路径，如 tests/unit.test.ts */
function shortPaths(text: string): string {
  return text.replace(/\S*\/r[0-9a-f]{12}\//g, '').slice(0, 400);
}

const names = (items: readonly CaseOutcome[]) => items.map((item) => `「${item.name}」`).join('、');

/** 测试在正确实现上失败的原因，换成能照着改的话。同一种原因只说一遍，后面列出受影响的测试 */
function explainFailures(failed: readonly CaseOutcome[]): string {
  const timedOut = failed.filter((item) => /timed out/i.test(firstLine(item.error)));
  const others = failed.filter((item) => !timedOut.includes(item));
  const parts: string[] = [];
  if (timedOut.length > 0) {
    parts.push(
      `超过 15 秒没有结束，在等一个不会出现的结果，或者忘了 await。涉及：${names(timedOut)}`,
    );
  }
  for (const item of others) {
    parts.push(
      `「${item.name}」：${shortPaths(firstLine(item.error).replace(/^AssertionError: /, ''))}`,
    );
  }
  return parts.join('；');
}

/** 卡住的测试：开始了但没有结束，被强制结束时停在这里 */
function hungCases(): CaseOutcome[] {
  return [...report.outcomes.values()].flatMap((outcome) =>
    [...outcome.cases.values()].filter((item) => item.state === 'started'),
  );
}

/** 正确实现上有测试没通过、没跑完或没能加载时，后面各条统一先指回第一条 */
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

// region correct
test('测试在正确的实现上全部通过', () => {
  if (report.kind === 'timeout') {
    const hung = [...new Set(hungCases().map((item) => `「${item.name}」`))];
    fail(
      `测试运行超过 ${report.timeoutMs / 1000} 秒还没结束，已强制结束。常见原因是循环等某个条件、一直占着线程。${hung.length > 0 ? `卡在：${hung.join('、')}` : ''}`,
      `${report.timeoutMs / 1000} 秒内跑完`,
      `超过 ${report.timeoutMs / 1000} 秒`,
    );
  }
  if (report.kind === 'crashed') {
    fail(
      '测试工具没能跑完，下面是它最后的输出',
      '测试正常跑完',
      shortPaths(report.output.trim().split('\n').slice(-5).join(' ')),
    );
  }
  const correct = report.outcomes.get(CORRECT.id)!;
  if (correct.moduleErrors.length > 0) {
    fail(
      '测试文件没能运行：语法错误、导入的文件或名字写错了，或者 beforeAll 里出了错（比如起库、建表失败）',
      '测试文件能加载，beforeAll 正常结束',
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
// endregion correct

// region mutants
/** 已经照提示写了测试、还是没发现时，多半是下面的原因（课文「常见错误」） */
const IF_ALREADY_TESTED: Partial<Record<string, string>> = {
  'no-rollback':
    '已经写了这样的测试还没发现：看 setup 给 buildApp 的是不是 createPgStore(pool)，有没有把每个测试包在事务里回滚。',
  'no-timezone':
    '已经写了这样的测试还没发现：看 setup 给 buildApp 的是不是 createPgStore(pool)，比较的是不是从库里读回来的时间。',
};
for (const group of MUTANT_GROUPS) {
  test(group.name, () => {
    const valid = [...validCases(report).values()];
    if (valid.length === 0 || correctRunHasProblems()) {
      fail(FIX_CORRECT_FIRST, '测试在正确的实现上全部通过', '还没有');
    }
    const missed = MUTANTS.filter(
      (mutant) => group.ids.includes(mutant.id) && failedIn(report, mutant.id).length === 0,
    );
    if (missed.length === 0) return;

    const silent = valid.filter((item) => item.assertionCalls === 0);
    const describe = (mutant: (typeof missed)[number]) =>
      `用户会看到：${mutant.symptom}。${mutant.hint}。${IF_ALREADY_TESTED[mutant.id] ?? ''}`;
    const story =
      missed.length === 1
        ? `换上一个有错误的实现：${missed[0]!.bug}。${describe(missed[0]!)}你的测试全都通过了，没有发现它。`
        : `换上 ${missed.length} 个各错一处的实现，你的测试在每一个上都全部通过，没有发现：${missed
            .map((mutant, index) => `${'①②③'[index]}${mutant.bug}。${describe(mutant)}`)
            .join('')}`;
    fail(
      story +
        (silent.length > 0
          ? `另外，${names(silent)}没有调用过 expect，在任何实现上都会通过。`
          : ''),
      missed.length === 1 ? '至少一个测试在这个实现上失败' : '每个错误的实现上都至少一个测试失败',
      missed.length === 1
        ? `全部 ${valid.length} 个测试都通过了`
        : `${missed.map((mutant) => `「${mutant.bug}」`).join('、')}上，全部 ${valid.length} 个测试都通过了`,
    );
  });
}
// endregion mutants

// region isolation
test('测试之间互不影响：倒序、打乱顺序也全部通过', () => {
  if (validCases(report).size === 0 || correctRunHasProblems()) {
    fail(FIX_CORRECT_FIRST, '测试在正确的实现上全部通过', '还没有');
  }
  for (const run of [REVERSED, SHUFFLED]) {
    const outcome = report.outcomes.get(run.id);
    if (outcome !== undefined && outcome.moduleErrors.length > 0) {
      fail(
        `同样的测试${run.order === 'reverse' ? '倒过来' : '打乱顺序'}跑，测试文件没能运行`,
        '测试文件能加载，beforeAll 正常结束',
        loadError(outcome.moduleErrors[0]),
      );
    }
    const failed = failedIn(report, run.id);
    if (failed.length > 0) {
      fail(
        `同样的测试在同一份正确的实现上，${run.order === 'reverse' ? '倒过来' : '打乱顺序'}跑就失败了：失败的测试用到了别的测试留下的数据，或者被别的测试留下的数据干扰。让每个测试自己准备要用的数据（比如每个测试用新的用户编号），不依赖执行顺序。${explainFailures(failed)}`,
        '换了顺序也全部通过',
        `${failed.length} 个测试失败`,
      );
    }
  }
});
// endregion isolation
