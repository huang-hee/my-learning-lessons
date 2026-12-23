import { join, relative, sep } from 'node:path';
import { isPassed, type JudgeOutcome, type LessonLocation } from '@mll/lesson-cli';
import { CORRECT_DIR, correctCaseProblems, readCorrectCases } from './correct-cases.ts';
import { stubDirectory } from './trivial/index.ts';
import { withVariant } from './variants.ts';
import {
  applyChanges,
  readWrongCases,
  WRONG_DIR,
  WRONG_FILE,
  wrongCaseProblems,
  type WrongOutcome,
} from './wrong-cases.ts';

/** 判题分不分得出对错。豁免清单按规则名登记 */
export const JUDGE_RULES = ['空实现', '错误实现', '其他正确写法'] as const;
export type JudgeRule = (typeof JUDGE_RULES)[number];

/** 一条规则的结论：problems 为空就是达标 */
export interface RuleResult {
  rule: JudgeRule;
  summary: string;
  problems: string[];
}

type RunJudge = (location: LessonLocation, targetDir: string) => Promise<JudgeOutcome>;

/**
 * 什么都没做时最多能满足的比例。第 0～2 阶段和 3.9 里最高的正好是一半
 * （1.2 的起始代码 8 条满足 4 条，2.16 的空实现 6 条满足 3 条），中位数为 0。
 * 超过一半，说明多数要求不看学习者写了什么。
 */
export const MAX_FREE_SHARE = 0.5;

/** 空实现按规则能满足的要求名；没跑完、没编译过的没有结论，返回 undefined */
function freeRequirements(outcome: JudgeOutcome): string[] | undefined {
  if (outcome.kind !== 'completed') return undefined;
  if (outcome.results.some((result) => result.loadFailed)) return undefined;
  return outcome.results.filter((result) => result.passed).map((result) => result.name);
}

function shareProblems(label: string, outcome: JudgeOutcome): string[] {
  const free = freeRequirements(outcome);
  if (free === undefined || outcome.kind !== 'completed') return [];
  const total = outcome.results.length;
  const limit = Math.floor(total * MAX_FREE_SHARE);
  if (free.length <= limit) return [];
  return [
    `${label}就满足了 ${total} 条里的 ${free.length} 条，最多 ${limit} 条。下面这些要求没有检验学习者写的代码，改成断言具体的行为和结果，或者并进别的要求：`,
    ...free.map((name) => `  ✓ ${name}`),
  ];
}

/** 参考实现或判题在 projects/ 下的契约课：判题要启动真实的服务，空实现的服务起不来，跑了也没有结论 */
function usesSharedService(location: LessonLocation): boolean {
  return [location.solutionDir, location.testsDir].some((dir) =>
    relative(location.lessonDir, dir).split(sep).includes('..'),
  );
}

/**
 * 空实现：把起始代码里学习者要改的函数换成「一进来就返回空值」，再判一次。
 * 起始代码自己的结果也按同样的上限核对：几乎写完的起始代码，和空实现能过是同一个问题。
 */
export async function checkTrivial(
  location: LessonLocation,
  starter: JudgeOutcome,
  runJudge: RunJudge,
): Promise<RuleResult> {
  const rule = '空实现';
  const problems = shareProblems('起始代码什么都没改，', starter);
  const starterFree = freeRequirements(starter)?.length;
  const base = starterFree === undefined ? '' : `起始代码满足 ${starterFree} 条`;
  if (usesSharedService(location)) {
    return { rule, problems, summary: `${base}；契约课不生成空实现` };
  }

  let functions: string[] = [];
  const python = ['uv', 'run', '--project', location.lessonDir, 'python'];
  const outcome = await withVariant(
    location,
    location.starterDir,
    (dir) => {
      functions = stubDirectory(dir, location.solutionDir, python);
    },
    (dir) => (functions.length === 0 ? Promise.resolve(undefined) : runJudge(location, dir)),
  );
  if (outcome === undefined) {
    return { rule, problems, summary: `${base}；要改的不是函数，没有空实现可判` };
  }
  problems.push(...shareProblems(`${functions.length} 个函数都换成空实现，`, outcome));
  const free = freeRequirements(outcome);
  return {
    rule,
    problems,
    summary: `${base}，空实现${free === undefined ? '跑不起来' : `满足 ${free.length} 条`}`,
  };
}

/** 错误实现：逐份改出来判题，核对声明的要求确实没满足。写法见 wrong-cases.ts。 */
export async function checkWrongCases(
  location: LessonLocation,
  solution: JudgeOutcome,
  mistakeTitles: readonly string[] | undefined,
  runJudge: RunJudge,
): Promise<RuleResult> {
  const rule = '错误实现';
  const loaded = readWrongCases(location.lessonDir, mistakeTitles);
  if (loaded === undefined) {
    return {
      rule,
      summary: '',
      problems: [
        `没有 ${WRONG_FILE}：把「常见错误」和投机的写法（写死输出、去掉关键一步）各写成一份错误实现，验证判题会判不过。写法见 docs/05-课程编写规范.md「错误实现」`,
      ],
    };
  }
  const requirements = new Set(
    solution.kind === 'completed' ? solution.results.map((result) => result.name) : [],
  );
  const problems = [...loaded.problems];
  for (const item of loaded.cases) {
    const result: WrongOutcome = { item };
    try {
      result.outcome = await withVariant(
        location,
        location.solutionDir,
        (dir) => applyChanges(dir, join(location.lessonDir, WRONG_DIR), item),
        (dir) => runJudge(location, dir),
      );
    } catch (error) {
      result.error = (error as Error).message;
    }
    problems.push(...wrongCaseProblems(result, requirements));
  }
  return { rule, problems, summary: `${loaded.cases.length} 份都判为不通过` };
}

/** 其他正确写法：逐份改出来判题，必须全部满足。没有清单的课不检查，返回 undefined。 */
export async function checkCorrectCases(
  location: LessonLocation,
  runJudge: RunJudge,
): Promise<RuleResult | undefined> {
  const loaded = readCorrectCases(location.lessonDir);
  if (loaded === undefined) return undefined;
  const problems = [...loaded.problems];
  for (const item of loaded.cases) {
    try {
      const outcome = await withVariant(
        location,
        location.solutionDir,
        (dir) => applyChanges(dir, join(location.lessonDir, CORRECT_DIR), item),
        (dir) => runJudge(location, dir),
      );
      problems.push(...correctCaseProblems(item.title, outcome));
    } catch (error) {
      problems.push(`「${item.title}」没能运行：${(error as Error).message}`);
    }
  }
  return {
    rule: '其他正确写法',
    problems,
    summary: `${loaded.cases.length} 份都满足全部要求`,
  };
}

/**
 * 起始代码、参考答案都正常判完才有意义：参考答案自己都没过，错误实现「不通过」说明不了什么。
 * 没给起始代码的结果时不检查空实现；variants 为 false 时不检查错误实现和其他正确写法。
 */
export async function checkJudgeStrength(
  location: LessonLocation,
  outcomes: { starter: JudgeOutcome | undefined; solution: JudgeOutcome },
  mistakeTitles: readonly string[] | undefined,
  runJudge: RunJudge,
  { variants }: { variants: boolean },
): Promise<RuleResult[] | undefined> {
  const { starter, solution } = outcomes;
  if (!isPassed(solution)) return undefined;
  const correct = variants ? await checkCorrectCases(location, runJudge) : undefined;
  return [
    ...(starter === undefined ? [] : [await checkTrivial(location, starter, runJudge)]),
    ...(variants ? [await checkWrongCases(location, solution, mistakeTitles, runJudge)] : []),
    ...(correct === undefined ? [] : [correct]),
  ];
}
