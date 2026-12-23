import type { Problem, Variable } from '../ui/editor-types.ts';

const found: Variable[] = [
  { name: 'search.title', detail: '检索制度 · 标题', sample: '差旅与报销' },
  { name: 'search.limitYuan', detail: '检索制度 · 每晚上限', sample: '650' },
];
const drafted: Variable[] = [
  { name: 'draft.nightlyLimitYuan', detail: '生成通知参数 · 每晚金额', sample: '600' },
  { name: 'draft.nights', detail: '生成通知参数 · 晚数', sample: '2' },
];

/** 通知排在「检索制度」后面，只能用检索的产物；摘要排在最后，两步的产物都能用 */
export const upstream = { notice: found, summary: [...found, ...drafted] };

export const templates = {
  notice: [
    '# 住宿报销通知',
    '',
    '依据《{{search.title}}》，本次住宿每晚最多报销 {{search.limitYuan}} 元。',
    '',
  ].join('\n'),
  summary: [
    '# 审批摘要',
    '',
    '每晚 {{draft.nightlyLimitYuan}} 元，共 {{draft.nights}} 晚，上限 {{search.limitYuan}} 元。',
    '',
  ].join('\n'),
};

/** 名字只差大小写，或者只写了点后面那一段时，猜出用户想写的是哪一个 */
function closest(name: string, variables: readonly Variable[]): Variable | undefined {
  const wanted = name.toLowerCase();
  return variables.find((variable) => {
    const known = variable.name.toLowerCase();
    return known === wanted || known.endsWith(`.${wanted.split('.').at(-1)}`);
  });
}

export function checkTemplate(text: string, variables: readonly Variable[]): Problem[] {
  const problems: Problem[] = [];
  for (const match of text.matchAll(/\{\{([^{}\n]*)(\}\})?/g)) {
    const [whole, inner = '', closing] = match;
    const name = inner.trim();
    if (!closing) {
      const start = match.index;
      problems.push({ start, end: start + whole.length, message: '变量缺少结尾的 }}' });
      continue;
    }
    if (variables.some((variable) => variable.name === name)) continue;
    const start = match.index + 2 + inner.indexOf(name);
    const guess = closest(name, variables);
    problems.push({
      start,
      end: start + Math.max(name.length, 1),
      message: name ? `上游没有产物 ${name}` : '还没有写变量名',
      ...(name && guess ? { fix: { title: `改成 ${guess.name}`, text: guess.name } } : undefined),
    });
  }
  return problems;
}
