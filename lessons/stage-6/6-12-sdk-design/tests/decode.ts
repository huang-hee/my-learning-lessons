import { randomBytes } from 'node:crypto';
import { equal, fail, readAsk, requirement, show } from './support.ts';

const CITATION = {
  doc_id: 'expense-policy',
  title: '差旅与报销',
  version: 2,
  section: '住宿标准',
  start: 9,
  end: 23,
  quote: '住宿每晚最高报销 650 元。',
};
const ANSWERED = { status: 'answered', answer: '650 元', reason: null, citations: [CITATION] };
const REFUSED = { status: 'refused', answer: null, reason: 'no_evidence', citations: [] };

requirement('回答带着完整的出处：补上知识库编号，缺引用或位置不对时抛错并指出是哪个字段', () => {
  equal(
    readAsk(ANSWERED, 'travel'),
    {
      status: 'answered',
      answer: '650 元',
      citations: [
        {
          kbId: 'travel',
          docId: 'expense-policy',
          version: 2,
          title: '差旅与报销',
          section: '住宿标准',
          start: 9,
          end: 23,
          quote: '住宿每晚最高报销 650 元。',
        },
      ],
    },
    '解析一份正常的回答',
  );

  const cite = (change: object) => ({ ...ANSWERED, citations: [{ ...CITATION, ...change }] });
  const broken: Array<[what: string, field: string, value: unknown]> = [
    ['没有 citations', 'citations', { status: 'answered', answer: '650 元' }],
    ['citations 是空数组', 'citations', { ...ANSWERED, citations: [] }],
    ['answer 是空的', 'answer', { ...ANSWERED, answer: '' }],
    ['引用没有版本', 'version', cite({ version: undefined })],
    ['引用的版本是文字', 'version', cite({ version: '2' })],
    ['引用的结束位置不在开始之后', 'end', cite({ end: 9 })],
    ['引用没有原文', 'quote', cite({ quote: '' })],
    ['status 是约定以外的值', 'status', { ...ANSWERED, status: 'partial' }],
  ];
  for (const [what, field, value] of broken) {
    let message: string | undefined;
    let result: unknown;
    try {
      result = readAsk(value, 'travel');
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    if (message === undefined) fail(`${what}，readAsk 照样收下了`, '抛出错误', show(result));
    if (!message.includes(field)) {
      fail(`${what}，错误说明里看不出是哪个字段`, `说明里有 ${field}`, message);
    }
  }
});

requirement('服务端加了新的拒答原因或多余的字段时，仍然返回 refused，原因原样给出', () => {
  equal(
    readAsk(REFUSED, 'travel'),
    { status: 'refused', reason: 'no_evidence' },
    '解析一次正常的拒答',
  );
  equal(
    readAsk({ ...REFUSED, reason: 'out_of_scope', contact: '行政部' }, 'travel'),
    { status: 'refused', reason: 'out_of_scope' },
    '拒答原因是没见过的 out_of_scope，还多了 contact 字段',
  );
  // 以后会加什么原因，现在谁也不知道
  for (const reason of ['need_login', `reason_${randomBytes(3).toString('hex')}`]) {
    let result: unknown;
    try {
      result = readAsk({ ...REFUSED, reason }, 'travel');
    } catch (error) {
      result = error;
    }
    equal(result, { status: 'refused', reason }, `拒答原因是没见过的 ${reason}`);
  }
  const answered = readAsk({ ...ANSWERED, model: 'v2' }, 'travel');
  equal(answered.status, 'answered', '回答里多了 model 字段');
  for (const reason of [null, 3]) {
    let result: unknown;
    try {
      result = readAsk({ ...REFUSED, reason }, 'travel');
    } catch {
      continue;
    }
    fail(`拒答原因是 ${show(reason)}，readAsk 照样收下了`, '抛出错误', show(result));
  }
});
