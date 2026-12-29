import { checkRef, parseRef } from './evidence.ts';
import type { Catalog, Problem } from './types.ts';

type Loose = Record<string, unknown>;

const asObject = (value: unknown): Loose =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value } : {};
const asList = (value: unknown): unknown[] =>
  Array.isArray(value) ? Array.from<unknown>(value) : [];
const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const VAGUE = [
  ...['持续', '继续', '不断', '进一步', '以后', '大家', '优化', '提升', '加强', '完善', '改进'],
  ...['系统', '性能', '体验', '稳定', '更加', '更好', '无'],
];

function isVague(text: string): boolean {
  let left = text.replace(/[\s，。、；！的了]/g, '');
  for (const word of VAGUE) left = left.replaceAll(word, '');
  return left === '';
}

export function checkPlan(value: unknown, catalog: Catalog): Problem[] {
  const found: Problem[] = [];
  const need = (ok: boolean, path: string, message: string): boolean => {
    if (!ok) found.push({ path, message });
    return ok;
  };
  const needTexts = (item: Loose, keys: string[], prefix: string): void => {
    for (const key of keys) {
      const written = asText(item[key]);
      need(written !== '' && !isVague(written), `${prefix}${key}`, '要写具体的内容');
    }
  };

  const plan = asObject(value);
  needTexts(plan, ['title', 'scope', 'role'], '');
  need(catalog.hasRole(asText(plan['role'])), 'role', '没有这个岗位');

  const steps = asList(plan['nextSteps']).map(asObject);
  need(steps.length > 0, 'nextSteps', '没有下一步');
  const known = new Map<string, number>();
  steps.forEach((step, i) => {
    needTexts(step, ['id', 'action', 'owner', 'sample', 'doneWhen'], `nextSteps[${i}].`);
    const id = asText(step['id']);
    need(!known.has(id), `nextSteps[${i}].id`, '编号重复');
    known.set(id, i);
    if ('closes' in step) {
      need(catalog.hasAbility(asText(step['closes'])), `nextSteps[${i}].closes`, '没有这项能力');
    }
  });

  const evidenceOf = (item: Loose, prefix: string): string[] => {
    need(Array.isArray(item['evidence']), `${prefix}evidence`, '要写成数组');
    const refs = asList(item['evidence']);
    refs.forEach((ref, i) => {
      const reason = typeof ref === 'string' ? checkRef(ref, catalog) : '依据要写成文字';
      need(reason === null, `${prefix}evidence[${i}]`, reason ?? '');
    });
    return refs.filter((ref) => typeof ref === 'string');
  };

  const decisions = asList(plan['decisions']).map(asObject);
  need(decisions.length > 0, 'decisions', '没有取舍');
  decisions.forEach((item, i) => {
    const prefix = `decisions[${i}].`;
    needTexts(item, ['question', 'choice', 'reason', 'cost', 'revisit'], prefix);
    const options = new Set(asList(item['options']).map(asText));
    need(options.size >= 2 && !options.has(''), `${prefix}options`, '要有两个不同的方案');
    need(options.has(asText(item['choice'])), `${prefix}choice`, '选中的方案不在列表里');
    need(evidenceOf(item, prefix).length > 0, `${prefix}evidence`, '没有依据');
  });

  const claims = asList(plan['claims']).map(asObject);
  need(claims.length > 0, 'claims', '没有结论');
  claims.forEach((item, i) => {
    const prefix = `claims[${i}].`;
    needTexts(item, ['claim'], prefix);
    const files = evidenceOf(item, prefix).filter(
      (ref) => parseRef(ref)?.kind === 'file' && checkRef(ref, catalog) === null,
    );
    if (item['status'] === 'verified') {
      need(files.length > 0, `${prefix}evidence`, '没有能打开的文件');
    } else if (need(item['status'] === 'unverified', `${prefix}status`, '状态写错了')) {
      need(known.has(asText(item['next'])), `${prefix}next`, '没有对应的下一步');
    }
  });

  const risks = asList(plan['risks']).map(asObject);
  need(risks.length > 0, 'risks', '没有风险');
  risks.forEach((item, i) => {
    needTexts(item, ['risk'], `risks[${i}].`);
    need(known.has(asText(item['next'])), `risks[${i}].next`, '没有对应的下一步');
  });

  need(Array.isArray(plan['products']), 'products', '没有产物时写一个空数组');
  asList(plan['products'])
    .map(asObject)
    .forEach((item, i) => {
      const prefix = `products[${i}].`;
      needTexts(item, ['name'], prefix);
      const ref = asText(item['ref']);
      const usable = checkRef(ref, catalog) === null && parseRef(ref)?.kind !== 'lesson';
      need(usable, `${prefix}ref`, '要写能打开的文件或链接');
      const shows = asList(item['shows']).map(asText);
      const known = shows.length > 0 && shows.every((id) => catalog.hasAbility(id));
      need(known, `${prefix}shows`, '要写能力清单里的编号');
    });
  return found;
}
