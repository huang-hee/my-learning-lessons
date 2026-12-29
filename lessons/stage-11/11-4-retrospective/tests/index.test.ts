import { checkPlan as referenceCheck } from '../solution/src/plan.ts';
import { ROLES } from '../solution/src/roles.ts';
import type { NextStep, Product, Role, Row } from '../solution/src/types.ts';
import {
  catalog,
  changed,
  check,
  everythingExists,
  expectClean,
  expectEvery,
  expectProblem,
  fail,
  goodPlan,
  load,
  realCatalog,
} from './support.ts';

async function expectRef(text: string, expected: unknown): Promise<void> {
  const { parseRef } = await load('evidence');
  const actual = parseRef(text);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(`parseRef(${JSON.stringify(text)}) 的结果不对。`, expected, actual);
  }
}

check('依据只认三种写法：课程编号、仓库里的文件、https 链接', async () => {
  await expectRef('2.19', { kind: 'lesson', id: '2.19' });
  await expectRef('R.5', { kind: 'lesson', id: 'R.5' });
  await expectRef('projects/app/src/main.ts', { kind: 'file', path: 'projects/app/src/main.ts' });
  await expectRef('.github/workflows/ci.yml', { kind: 'file', path: '.github/workflows/ci.yml' });
  await expectRef('https://sre.google/books/', { kind: 'link', url: 'https://sre.google/books/' });
  await expectRef('2.19 的测试结果', null);
  await expectRef('同事都说好用', null);
  await expectRef('http://example.com/a', null);
  await expectRef('https://', null);
  await expectRef('./docs/review.md', null);
  await expectRef('', null);
});

async function expectChecked(text: string, mention: string | null): Promise<void> {
  const { checkRef } = await load('evidence');
  const reason = checkRef(text, catalog);
  if (mention === null) {
    if (reason !== null) fail(`checkRef(${JSON.stringify(text)}) 应该对得上。`, null, reason);
  } else if (reason?.includes(mention) !== true) {
    fail(
      `checkRef(${JSON.stringify(text)}) 应该对不上。`,
      `返回一段原因，里面有「${mention}」`,
      reason,
    );
  }
}

check('课程编号要在课程总表里，文件要在仓库里，对不上时原因里写着是哪一条', async () => {
  await expectChecked('2.19', null);
  await expectChecked('docs/review.md', null);
  await expectChecked('https://sre.google/books/', null);
  await expectChecked('2.99', '2.99');
  await expectChecked('docs/missing.md', 'docs/missing.md');
  await expectChecked('同事都说好用', '同事都说好用');
});

check('绝对路径和带 .. 的路径，换一台电脑就打不开，不算仓库里的文件', async () => {
  const { checkRef } = await load('evidence');
  const usable = checkRef('docs/review.md', everythingExists);
  if (usable !== null) fail('docs/review.md 从仓库根目录写起，谁都打得开。', null, usable);
  for (const path of [
    '/Users/me/app/docs/review.md',
    'C:/work/docs/review.md',
    '../other/docs/review.md',
    'docs/../../secret/review.md',
  ]) {
    const reason = checkRef(path, everythingExists);
    if (reason === null) {
      fail(`${path} 在这台电脑上打得开，别人的电脑上打不开。`, '返回一段原因', null);
    }
  }
});

check('计划缺了字段、混进 null 或 status 写错时，把每一处都指出来，不抛错', async () => {
  await expectClean('完整的计划不该有问题。', goodPlan());
  const { checkPlan } = await load('plan');
  for (const value of [null, undefined, 'plan', [], {}]) {
    if (checkPlan(value, catalog).length === 0) {
      fail(`checkPlan(${JSON.stringify(value)}) 当成了完整的计划。`, '至少一处问题', []);
    }
  }
  const texts: (string | number)[][] = [
    ['title'],
    ['scope'],
    ['role'],
    ...['question', 'choice', 'reason', 'cost', 'revisit'].map((key) => ['decisions', 0, key]),
    ['claims', 0, 'claim'],
    ['risks', 0, 'risk'],
  ];
  for (const path of texts) await expectProblem(`去掉 ${path.join('.')}`, path, undefined);
  await expectProblem('claims 写成了 null', ['claims'], null);
  await expectProblem('decisions 里混进了 null', ['decisions', 0], null);
  await expectProblem('risks 里混进了 null', ['risks', 0], null);
  await expectProblem('options 里混进了 null', ['decisions', 0, 'options'], ['地址栏', null]);
  await expectProblem('下一步没有写 id', ['nextSteps', 0, 'id'], undefined);
  await expectProblem(
    '还没核对的结论，依据的文件不存在',
    ['claims', 1, 'evidence'],
    ['docs/missing.md'],
  );
  await expectProblem('一条结论没有 evidence', ['claims', 0, 'evidence'], undefined);
  await expectProblem('status 写成了 done', ['claims', 0, 'status'], 'done');
  await expectProblem('依据里混进了数字', ['decisions', 0, 'evidence'], [2.19]);
  const [decision] = goodPlan().decisions;
  await expectEvery(
    {
      ...goodPlan(),
      scope: '',
      decisions: [{ ...decision, cost: '', options: ['地址栏'] }],
      claims: [null, { claim: '刷新以后还在同一页。', status: 'done', evidence: [] }],
      risks: [{ risk: '旧链接可能打不开。', next: 'S9' }],
    },
    [
      'scope',
      'decisions[0].cost',
      'decisions[0].options',
      'claims[0]',
      'claims[1].status',
      'risks[0].next',
    ],
  );
});

check('每项取舍至少比较两个方案，选的是其中一个，理由、代价和重新选的条件不能是空话', async () => {
  const at = ['decisions', 0];
  await expectProblem('只有一个方案', [...at, 'options'], ['地址栏']);
  await expectProblem('两个方案一样', [...at, 'options'], ['地址栏', '地址栏']);
  await expectProblem('选的不在方案里', [...at, 'choice'], '本机存储');
  await expectProblem('没有写代价', [...at, 'cost'], '');
  await expectProblem('没有写什么时候重新选', [...at, 'revisit'], undefined);
  await expectProblem('理由是「更加稳定，体验更好」', [...at, 'reason'], '更加稳定，体验更好');
  await expectProblem('代价是「无」', [...at, 'cost'], '无');
  await expectProblem('重新选的条件是「以后」', [...at, 'revisit'], '以后');
  await expectProblem('没有依据', [...at, 'evidence'], []);
  await expectProblem('依据的文件不存在', [...at, 'evidence'], ['docs/missing.md']);
  await expectClean(
    '只有一条课程编号作依据，取舍可以这样写。',
    changed([...at, 'evidence'], ['4.20']),
  );
});

check('标成 verified 的结论要有一个能打开的文件作依据，只有课程编号或链接不算', async () => {
  const at = ['claims', 0, 'evidence'];
  await expectProblem('一条依据都没有', at, []);
  await expectProblem('只有课程编号', at, ['2.19']);
  await expectProblem('只有链接', at, ['https://sre.google/books/']);
  await expectProblem('文件不存在', at, ['docs/missing.md']);
  await expectClean('文件和课程编号一起写是可以的。', changed(at, ['2.19', 'docs/review.md']));
});

check('还没核对的结论和每个风险，都指向一条真实存在的下一步', async () => {
  await expectProblem('还没核对的结论没有写 next', ['claims', 1, 'next'], undefined);
  await expectProblem('还没核对的结论指向不存在的 S9', ['claims', 1, 'next'], 'S9');
  await expectProblem('风险没有写 next', ['risks', 0, 'next'], '');
  await expectProblem('风险指向不存在的 S9', ['risks', 0, 'next'], 'S9');
  await expectProblem('两条下一步用了同一个 id', ['nextSteps', 1, 'id'], 'S1', 'nextSteps[1]');
});

check('岗位、closes 和 shows 都指向清单里有的，产物是能打开的文件或链接', async () => {
  await expectProblem('岗位写成了清单里没有的 raeder', ['role'], 'raeder');
  await expectProblem('closes 写成了清单里没有的 shp', ['nextSteps', 1, 'closes'], 'shp');
  await expectProblem('没有写 products', ['products'], undefined);
  await expectProblem('products 里混进了 null', ['products', 0], null);
  await expectProblem('产物没有写 name', ['products', 0, 'name'], undefined);
  await expectProblem('产物没有写 shows', ['products', 0, 'shows'], undefined);
  await expectProblem('shows 写成了清单里没有的 wrte', ['products', 0, 'shows'], ['wrte']);
  await expectProblem('产物没有写 ref', ['products', 0, 'ref'], undefined);
  await expectProblem('产物的文件不存在', ['products', 0, 'ref'], 'docs/missing.md');
  await expectProblem('产物写的是课程编号', ['products', 0, 'ref'], '4.20');
  await expectClean('还没有产物，可以先空着。', changed(['products'], []));
  await expectClean(
    '下一步不补能力，可以不写 closes。',
    changed(['nextSteps', 1, 'closes'], undefined),
  );
});

check('下一步写清做什么、谁来做、用什么样本、看到什么算完成，全是空话的不算', async () => {
  for (const key of ['action', 'owner', 'sample', 'doneWhen']) {
    await expectProblem(`下一步没有写 ${key}`, ['nextSteps', 0, key], undefined);
  }
  await expectProblem('下一步只写了空格', ['nextSteps', 0, 'owner'], '   ');
  await expectProblem('动作是「持续优化性能」', ['nextSteps', 0, 'action'], '持续优化性能');
  await expectProblem('完成标准是「继续提升。」', ['nextSteps', 1, 'doneWhen'], '继续提升。');
  await expectProblem(
    '动作是「进一步提升系统性能，优化体验」',
    ['nextSteps', 0, 'action'],
    '进一步提升系统性能，优化体验',
  );
  await expectProblem('负责人是「大家」', ['nextSteps', 0, 'owner'], '大家');
  await expectProblem('样本是「无」', ['nextSteps', 0, 'sample'], '无');
  await expectClean(
    '「优化首页的查询」说了是哪里，不是空话。',
    changed(['nextSteps', 0, 'action'], '优化首页的查询'),
  );
  await expectClean(
    '「持续录三天性能记录」带着「持续」，但说了录什么、录多久。',
    changed(['nextSteps', 0, 'action'], '持续录三天性能记录'),
  );
  await expectClean(
    '「补上告警」只有四个字，也说清了。',
    changed(['nextSteps', 0, 'action'], '补上告警'),
  );
});

/** 每次返回新的一份，前一条用例改动了它也不影响后面 */
const testRole = (): Role => ({
  id: 'reader',
  title: '测试用的岗位',
  abilities: [
    { id: 'draw', title: '画图', lessons: ['4.20'], must: false },
    { id: 'write', title: '写接口', lessons: ['2.19'], must: true },
    { id: 'ship', title: '发布', lessons: ['11.3'], must: true },
    { id: 'read', title: '读代码', lessons: ['R.5'], must: true },
  ],
});
const product = (ref: string, ...shows: string[]): Product => ({ name: `产物 ${ref}`, ref, shows });
const step = (id: string, closes?: string): NextStep => ({
  ...goodPlan().nextSteps[0]!,
  id,
  ...(closes === undefined ? {} : { closes }),
});

async function table(
  products: Product[],
  steps: NextStep[] = [],
  role = testRole(),
): Promise<Row[]> {
  const { buildTable } = await load('gaps');
  return buildTable(role, products, steps, catalog);
}

check('自查表列出岗位的每项能力，有能打开的产物才算具备，课程编号不算产物', async () => {
  const rows = await table([
    product('docs/review.md', 'write', 'ship'),
    product('docs/missing.md', 'draw'),
    product('https://example.com/demo', 'read'),
    product('11.3', 'draw'),
  ]);
  const actual = Object.fromEntries(
    rows.map(({ ability, products, gap }) => [ability.id, { products, gap }]),
  );
  const expected = {
    draw: { products: [], gap: true },
    read: { products: ['产物 https://example.com/demo'], gap: false },
    ship: { products: ['产物 docs/review.md'], gap: false },
    write: { products: ['产物 docs/review.md'], gap: false },
  };
  for (const [id, row] of Object.entries(expected)) {
    if (JSON.stringify(actual[id]) !== JSON.stringify(row)) {
      fail(`能力 ${id} 的那一行不对。产物有存在的、不存在的、链接和课程编号。`, row, actual[id]);
    }
  }
  if (rows.length !== 4) fail('岗位有 4 项能力，每项一行。', 4, rows.length);
});

check('没有产物的能力算缺口，必须有的排在前面，并写出靠哪一条下一步补上', async () => {
  const role = testRole();
  const before = role.abilities.map(({ id }) => id).join('、');
  const steps = [step('S1'), step('S2', 'ship')];
  const rows = await table([product('docs/review.md', 'write')], steps, role);
  const actual = rows.map(({ ability, stepId }) => `${ability.id}:${stepId ?? '没有安排'}`);
  const expected = ['ship:S2', 'read:没有安排', 'draw:没有安排', 'write:没有安排'];
  if (actual.join() !== expected.join()) {
    fail(
      '能力依次是 draw（加分）、write、ship、read（必须），只有 write 有产物，S2 补 ship。',
      expected,
      actual,
    );
  }
  const after = role.abilities.map(({ id }) => id).join('、');
  if (before !== after) fail('buildTable 改动了传进来的岗位。', before, after);
});

check('自己的计划没有问题，至少两项取舍，核对过的和还没核对的结论都有', async () => {
  const { myPlan } = await load('my-plan');
  const problems = referenceCheck(myPlan, await realCatalog());
  if (problems.length > 0) fail('检查 myPlan。', '没有问题', problems);
  if (myPlan.decisions.length < 2)
    fail('myPlan 的取舍太少。', '至少 2 项', myPlan.decisions.length);
  for (const status of ['verified', 'unverified']) {
    if (!myPlan.claims.some((claim) => claim.status === status)) {
      fail(`myPlan 里没有 ${status} 的结论。`, `至少一条 ${status}`, myPlan.claims);
    }
  }
});

check('自己目标岗位里每个必须补的缺口，都有一条下一步去补', async () => {
  const { myPlan } = await load('my-plan');
  const wanted = ROLES.find(({ id }) => id === myPlan.role);
  if (wanted === undefined) {
    return fail(
      'myPlan.role 不是 roles.ts 里的岗位。',
      ROLES.map(({ id }) => id),
      myPlan.role,
    );
  }
  const { buildTable } = await import('../solution/src/gaps.ts');
  const left = buildTable(wanted, myPlan.products, myPlan.nextSteps, await realCatalog())
    .filter(({ gap, ability, stepId }) => gap && ability.must && stepId === null)
    .map(({ ability }) => `${ability.id} ${ability.title}`);
  if (left.length > 0) fail('这些能力没有产物，也没有哪条下一步的 closes 写着它。', [], left);
});
