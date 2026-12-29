// region place
import { checkRef, parseRef, type Ref } from './evidence.ts';
import type { Catalog, Problem } from './types.ts';

/** 计划里的一个位置：路径、那里的值，和一份共用的问题清单 */
class Place {
  readonly path: string;
  readonly value: unknown;
  readonly #problems: Problem[];

  constructor(path: string, value: unknown, problems: Problem[]) {
    this.path = path;
    this.value = value;
    this.#problems = problems;
  }

  report(message: string): void {
    this.#problems.push({ path: this.path, message });
  }

  /** 走到一个字段。value 可能是任何东西，不是对象时当作没有这个字段 */
  at(key: string): Place {
    const { value } = this;
    const found: unknown =
      typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
    return new Place(this.path === '' ? key : `${this.path}.${key}`, found, this.#problems);
  }

  /** 当作列表来读，每一项又是一个位置 */
  items(least: number): Place[] {
    if (!Array.isArray(this.value)) {
      this.report('没有写，应该是一个数组');
      return [];
    }
    const all = Array.from<unknown>(this.value); // 空位变成 undefined，map 才不会跳过
    const { length } = all;
    if (length < least) this.report(`至少要有 ${least} 项，现在是 ${length} 项`);
    return all.map((item, i) => new Place(`${this.path}[${i}]`, item, this.#problems));
  }
}
// endregion place

// region text
/** 只由这些词拼成的句子，等于没有写 */
const EMPTY_WORDS = [
  '无|没有|暂无|待定|大家|团队|看情况|必要时|以后|尽快',
  '继续|持续|进一步|不断|重新|优化|提升|提高|加强|完善',
  '改进|改善|关注|推进|学习|评估|监控',
  '系统|代码|性能|质量|体验|稳定性?|能力|水平|效果',
  '更加?|好|很|做|把|到|得|的|了|[\\s，。、；！]',
];
const EMPTY_TALK = new RegExp(`^(?:${EMPTY_WORDS.join('|')})+$`);

/** 读一个名字或编号，没有写就记一处问题 */
function name(place: Place): string {
  const written = typeof place.value === 'string' ? place.value.trim() : '';
  if (written === '') place.report('没有写');
  return written;
}

/** 读一句说明，全是空话也记一处问题 */
function text(place: Place): void {
  const written = name(place);
  if (EMPTY_TALK.test(written)) place.report(`「${written}」是空话，写具体的事`);
}
// endregion text

// region evidence
/** 核对一条依据，返回它是哪一种，对不上时返回 null */
function readRef(place: Place, catalog: Catalog): Ref['kind'] | null {
  // 数字 2.10 会变成 2.1，所以编号也只认文字
  const ref = typeof place.value === 'string' ? place.value : '';
  const wrong = checkRef(ref, catalog);
  if (wrong !== null) place.report(wrong);
  return wrong === null ? (parseRef(ref)?.kind ?? null) : null;
}

/** 核对一组依据，返回里面有几个打得开的文件 */
function countFiles(evidence: Place, least: number, catalog: Catalog): number {
  const kinds = evidence.items(least).map((item) => readRef(item, catalog));
  return kinds.filter((kind) => kind === 'file').length;
}
// endregion evidence

// region decision
function checkDecision(decision: Place, catalog: Catalog): void {
  for (const key of ['question', 'reason', 'cost', 'revisit']) text(decision.at(key));
  const options = decision.at('options');
  const names = options.items(2).map(name);
  if (new Set(names).size < names.length) options.report('有两个方案是一样的');
  const choice = name(decision.at('choice'));
  if (!names.includes(choice)) decision.at('choice').report('要和 options 里的一项完全相同');
  countFiles(decision.at('evidence'), 1, catalog);
}
// endregion decision

// region claim
/** 当作编号来读，要在 list 这份清单里找得到 */
function checkId(place: Place, list: string, exists: (id: string) => boolean): void {
  const id = name(place);
  if (id !== '' && !exists(id)) place.report(`${list}里没有 ${id}`);
}

function checkClaim(claim: Place, stepIds: readonly string[], catalog: Catalog): void {
  text(claim.at('claim'));
  const evidence = claim.at('evidence');
  const files = countFiles(evidence, 0, catalog);
  const status = claim.at('status');
  if (status.value === 'verified') {
    if (files === 0) evidence.report('verified 要有一个打得开的文件作依据');
  } else if (status.value === 'unverified') {
    checkId(claim.at('next'), '下一步', (id) => stepIds.includes(id));
  } else {
    status.report('只能写 verified 或 unverified');
  }
}
// endregion claim

// region product
/** 产物要打得开，并写明能说明哪些能力 */
function checkProduct(product: Place, catalog: Catalog): void {
  name(product.at('name'));
  const ref = product.at('ref');
  if (readRef(ref, catalog) === 'lesson') ref.report('课程编号不是产物，写文件或链接');
  for (const ability of product.at('shows').items(1)) {
    checkId(ability, '能力清单', (id) => catalog.hasAbility(id));
  }
}
// endregion product

// region plan
/** 检查一份复盘计划，返回全部问题。value 可能是任何东西，不抛错 */
export function checkPlan(value: unknown, catalog: Catalog): Problem[] {
  const problems: Problem[] = [];
  const plan = new Place('', value, problems);
  name(plan.at('title'));
  text(plan.at('scope'));
  checkId(plan.at('role'), '岗位清单', (id) => catalog.hasRole(id));

  const stepIds: string[] = [];
  for (const step of plan.at('nextSteps').items(1)) {
    for (const key of ['action', 'owner', 'sample', 'doneWhen']) text(step.at(key));
    const id = name(step.at('id'));
    if (stepIds.includes(id)) step.at('id').report(`前面已经有一条 ${id}`);
    stepIds.push(id);
    const closes = step.at('closes'); // 不是每一步都补能力，可以不写
    if (closes.value !== undefined) {
      checkId(closes, '能力清单', (ability) => catalog.hasAbility(ability));
    }
  }
  for (const decision of plan.at('decisions').items(1)) checkDecision(decision, catalog);
  for (const claim of plan.at('claims').items(1)) checkClaim(claim, stepIds, catalog);
  for (const risk of plan.at('risks').items(1)) {
    text(risk.at('risk'));
    checkId(risk.at('next'), '下一步', (id) => stepIds.includes(id));
  }
  for (const product of plan.at('products').items(0)) checkProduct(product, catalog);
  return problems;
}
// endregion plan
