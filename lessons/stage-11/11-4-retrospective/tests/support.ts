import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inspect } from 'node:util';
import { test } from 'vitest';
import { openCatalog } from '../solution/src/catalog.ts';
import type * as Evidence from '../solution/src/evidence.ts';
import type * as Gaps from '../solution/src/gaps.ts';
import type * as MyPlan from '../solution/src/my-plan.ts';
import type * as Plan from '../solution/src/plan.ts';
import type * as Roles from '../solution/src/roles.ts';
import type { Catalog, Problem, ReviewPlan } from '../solution/src/types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const target = process.env['LESSON_TARGET'] ?? join(here, '..', 'solution');

/** 仓库根目录，自己的计划要拿真实的文件核对 */
export const repoRoot = join(here, '..', '..', '..', '..');

interface Modules {
  evidence: typeof Evidence;
  plan: typeof Plan;
  gaps: typeof Gaps;
  'my-plan': typeof MyPlan;
  roles: typeof Roles;
}

export async function load<Name extends keyof Modules>(name: Name): Promise<Modules[Name]> {
  return (await import(pathToFileURL(join(target, 'src', `${name}.ts`)).href)) as Modules[Name];
}

const show = (value: unknown): string =>
  typeof value === 'string' ? value : inspect(value, { depth: 6, breakLength: 100 });

export class CheckFailure extends Error {}

export function fail(what: string, expected: unknown, actual: unknown): never {
  throw new CheckFailure(`${what}\n期望：${show(expected)}\n实际：${show(actual)}`);
}

export function check(title: string, run: () => Promise<void> | void): void {
  test(title, async () => {
    try {
      await run();
    } catch (error) {
      if (error instanceof CheckFailure) throw error;
      fail('练习代码抛出了错误，后面没法检查。', '正常返回，不抛错', error);
    }
  });
}

/** 课程总表只有这几节，仓库里只有这几个文件 */
const LESSONS = ['2.19', '4.20', '11.3', 'R.5'];
const FILES = [
  'docs/review.md',
  'projects/app/src/main.ts',
  '.github/workflows/ci.yml',
  'README.md',
];

export const catalog: Catalog = {
  hasLesson: (id) => LESSONS.includes(id),
  hasFile: (path) => FILES.includes(path),
  hasRole: (id) => id === 'reader',
  hasAbility: (id) => ['draw', 'write', 'ship', 'read'].includes(id),
};

/** 本机上什么路径都打得开：考的是换一台电脑还能不能找到 */
export const everythingExists: Catalog = {
  hasLesson: () => true,
  hasFile: () => true,
  hasRole: () => true,
  hasAbility: () => true,
};

/** 真实的课程总表和文件。能力除了课程自带的，练习目录的 roles.ts 里自己加的也算 */
export async function realCatalog(): Promise<Catalog> {
  const { ROLES } = await load('roles');
  const own = new Set(ROLES.flatMap(({ abilities }) => abilities.map(({ id }) => id)));
  const bundled = openCatalog(repoRoot);
  return { ...bundled, hasAbility: (id) => own.has(id) || bundled.hasAbility(id) };
}

/** 一份没有问题的计划，每次返回新的一份 */
export function goodPlan(): ReviewPlan {
  return {
    title: '订阅页复盘',
    scope: '只包括订阅页，没有真实用户。',
    decisions: [
      {
        question: '状态放在哪里？',
        options: ['地址栏', '组件状态'],
        choice: '地址栏',
        reason: '把链接发给同事，打开的是同一页。',
        cost: '筛选条件会留在浏览历史里。',
        revisit: '筛选条件超过 2000 个字符时。',
        evidence: ['docs/review.md', '4.20'],
      },
    ],
    claims: [
      {
        claim: '刷新以后还在同一页。',
        status: 'verified',
        evidence: ['projects/app/src/main.ts'],
      },
      { claim: '一万行时也不卡。', status: 'unverified', evidence: [], next: 'S1' },
    ],
    risks: [{ risk: '旧链接里的参数名改过，可能打不开。', next: 'S2' }],
    role: 'reader',
    products: [
      { name: '订阅页的复盘', ref: 'docs/review.md', shows: ['write'] },
      { name: '演示页', ref: 'https://example.com/demo', shows: ['read'] },
    ],
    nextSteps: [
      {
        id: 'S1',
        action: '用一万行数据录一次性能记录。',
        owner: '周宁',
        sample: '一万行，录 3 次。',
        doneWhen: '最长的一帧低于 50 毫秒。',
      },
      {
        id: 'S2',
        action: '把上个月的 20 条旧链接逐条打开。',
        owner: '周宁',
        sample: '访问日志里最常见的 20 条。',
        doneWhen: '20 条都打开对应的页面。',
        closes: 'ship',
      },
    ],
  };
}

type Path = (string | number)[];

/** 把好计划里的一处换掉，value 是 undefined 时删掉这个字段 */
export function changed(path: Path, value: unknown): unknown {
  const plan: unknown = goodPlan();
  let holder = plan as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) holder = holder[key] as Record<string | number, unknown>;
  const last = path.at(-1) ?? '';
  if (value === undefined) Reflect.deleteProperty(holder, last);
  else holder[last] = value;
  return plan;
}

/** claims[1].next 这样的写法，方便和 Problem.path 比 */
const written = (path: Path): string =>
  path
    .map((key) => (typeof key === 'number' ? `[${key}]` : `.${key}`))
    .join('')
    .slice(1);

/** 换掉一处以后，checkPlan 要指出 where 开头的问题 */
export async function expectProblem(
  what: string,
  path: Path,
  value: unknown,
  where = written(path),
): Promise<void> {
  const { checkPlan } = await load('plan');
  const plan = changed(path, value);
  let problems: Problem[];
  try {
    problems = checkPlan(plan, catalog);
  } catch (error) {
    return fail(`${what}，checkPlan 抛了错。`, `返回一处 path 以 ${where} 开头的问题`, error);
  }
  if (!problems.some((item) => item.path.startsWith(where))) {
    fail(`${what}，checkPlan 没有指出来。`, `有一处问题的 path 以 ${where} 开头`, problems);
  }
}

/** 一份计划里有几处问题，每一处都要指出来 */
export async function expectEvery(plan: unknown, wheres: string[]): Promise<void> {
  const { checkPlan } = await load('plan');
  const problems = checkPlan(plan, catalog);
  const missed = wheres.filter((where) => !problems.some(({ path }) => path.startsWith(where)));
  if (missed.length > 0) {
    fail(`一份计划里有 ${wheres.length} 处问题，漏掉了 ${missed.join('、')}。`, wheres, problems);
  }
}

/** 没有毛病的计划不能报问题 */
export async function expectClean(what: string, plan: unknown): Promise<void> {
  const { checkPlan } = await load('plan');
  const problems = checkPlan(plan, catalog);
  if (problems.length > 0) fail(what, '[]，没有问题', problems);
}
