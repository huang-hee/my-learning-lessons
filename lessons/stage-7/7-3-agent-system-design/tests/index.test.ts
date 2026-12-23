import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { test } from 'vitest';
import type { Design, Estimates, FailureName, RecordField, Scale } from '../solution/src/schema.ts';
import { BRIEF, DEADLINE_MS, FOLLOW_UP } from '../solution/src/brief.ts';
import {
  ACCESS,
  EVIDENCE,
  playAsk,
  playCrash,
  playDeadline,
  playRush,
  type Playback,
} from '../solution/src/world.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

function fail(what: string, expected: string, actual: string): never {
  throw new Error(`${what}\n期望：${expected}\n实际：${actual}`);
}

const show = (value: unknown): string =>
  inspect(value, { breakLength: Infinity, compact: true, depth: 3 }).replace(/\s*\n\s*/g, ' ');

const list = <Item>(value: readonly Item[] | undefined): readonly Item[] =>
  Array.isArray(value) ? (value as readonly Item[]) : [];

/** 取整份设计文档，先确认这条要求用到的几块都写了 */
async function read(...keys: (keyof Design)[]): Promise<Design> {
  const loaded = (await import(join(target, 'src', 'design.ts'))) as { design?: Partial<Design> };
  for (const key of keys) {
    const part = loaded.design?.[key];
    if (part === undefined || part === null) {
      fail(`design.ts 导出的 design 里没有 ${key}`, `按 schema.ts 的格式写出 ${key}`, show(part));
    }
  }
  return loaded.design as Design;
}

function report(what: string, expected: string, { log, problems }: Playback): void {
  if (problems.length === 0) return;
  fail(what, expected, `${problems.join('；')}。经过：${log.join(' → ') || '一步都没有做'}`);
}

const EXPECTED: Estimates = {
  peakPerSecond: (s) => ((s.employees * s.questionsPerDay) / (s.workHours * 3600)) * s.peakFactor,
  inFlight: (s) => EXPECTED.peakPerSecond(s) * s.secondsPerQuestion,
  tokensPerMinute: (s) => EXPECTED.peakPerSecond(s) * 60 * (s.inputTokens + s.outputTokens),
  indexBytes: (s) => s.documents * s.chunksPerDocument * s.dimensions * s.bytesPerDimension,
  costPerDay: (s) =>
    (s.employees *
      s.questionsPerDay *
      (s.inputTokens * s.inputPrice + s.outputTokens * s.outputPrice)) /
    1_000_000,
  todosPerDay: (s) => s.employees * s.questionsPerDay * s.handOffShare,
};
const LABELS: Record<keyof Estimates, { title: string; from: string }> = {
  peakPerSecond: { title: '高峰时每秒几个问题', from: '一天多少个、上班几小时、高峰是平均的几倍' },
  inFlight: { title: '高峰时同时处理几个', from: '每秒来几个、每个处理多久' },
  tokensPerMinute: { title: '高峰时每分钟多少 token', from: '一分钟来几个，输入和输出都算' },
  indexBytes: { title: '向量占多少字节', from: '文档、每份几段、每段几维、每维几个字节' },
  costPerDay: { title: '一天的模型费用（元）', from: '一天多少个，输入输出各按各的价' },
  todosPerDay: { title: '一天转给专员多少条', from: '一天多少个、转人工的占几成' },
};

/**
 * 题面和追问之外再换两组规模。三倍以内都算对，所以各组结果要隔得够远：
 * 一组人少、输出比输入长，一组人多、平均得很。写死的数字、漏掉的一项都会露出来
 */
const SCALES: [title: string, scale: Scale][] = [
  ['题面的规模', BRIEF],
  ['追问的规模', FOLLOW_UP],
  [
    '一组没公开的规模：人少，回答比资料长得多',
    {
      employees: 1200,
      questionsPerDay: 4,
      workHours: 10,
      peakFactor: 12,
      secondsPerQuestion: 40,
      inputTokens: 300,
      outputTokens: 6000,
      documents: 900,
      chunksPerDocument: 8,
      dimensions: 384,
      bytesPerDimension: 1,
      inputPrice: 1,
      outputPrice: 5,
      handOffShare: 0.02,
    },
  ],
  [
    '一组没公开的规模：全天都有人问，资料很长',
    {
      employees: 900_000,
      questionsPerDay: 6,
      workHours: 24,
      peakFactor: 4,
      secondsPerQuestion: 6,
      inputTokens: 30_000,
      outputTokens: 500,
      documents: 8_000_000,
      chunksPerDocument: 50,
      dimensions: 1536,
      bytesPerDimension: 4,
      inputPrice: 6,
      outputPrice: 24,
      handOffShare: 0.4,
    },
  ],
];
const round = (value: number): string =>
  value.toLocaleString('en-US', { maximumFractionDigits: value < 100 ? 1 : 0 });

test('六个估算是从规模算出来的，换几组规模，结果仍在正确值的三倍以内', async () => {
  const { estimates } = await read('estimates');
  for (const [title, scale] of SCALES) {
    for (const key of Object.keys(EXPECTED) as (keyof Estimates)[]) {
      const right = EXPECTED[key](scale);
      const actual: unknown =
        typeof estimates[key] === 'function' ? estimates[key](scale) : estimates[key];
      if (typeof actual !== 'number' || !(actual >= right / 3 && actual <= right * 3)) {
        const off =
          typeof actual === 'number' && actual > 0
            ? `，${actual > right ? '大' : '小'}了 ${round(Math.max(actual / right, right / actual))} 倍`
            : '';
        fail(
          `按${title}，${LABELS[key].title}（${key}）不在同一个数量级`,
          `和正确值差三倍以内。要用到：${LABELS[key].from}`,
          `${typeof actual === 'number' ? round(actual) : show(actual)}${off}`,
        );
      }
    }
  }
});

test('每一步都有组件负责，模型只写草稿，相邻两步之间有数据流接着', async () => {
  const { components, flows, pipeline } = await read('components', 'flows', 'pipeline');
  const kinds = new Map(components.map((item) => [item.id, item.kind]));
  if (kinds.size !== components.length) {
    fail('组件的名字不能重复', '每个 id 只出现一次', components.map((item) => item.id).join('、'));
  }
  for (const { from, to } of flows) {
    const missing = [from, to].find((id) => !kinds.has(id));
    if (missing !== undefined) {
      fail(`数据流 ${from} → ${to} 有一端没有组件接着`, '两端都写进 components', `没有 ${missing}`);
    }
  }
  if (pipeline.length === 0) fail('pipeline 是空的', '写出回答一个问题的每一步', '一步都没有');
  for (const { do: action, by } of pipeline) {
    const kind = kinds.get(by);
    if (kind === undefined) {
      fail(`${action} 写着由 ${by} 做`, `components 里有 ${by}`, `没有这个组件`);
    }
    if (action === 'generate' && kind !== 'model') {
      fail('generate 是模型写草稿', '由 kind 为 model 的组件做', `${by} 的 kind 是 ${kind}`);
    }
    // 把已经核对过的回答画出来，由页面做也行；其他都是判断，要在服务端
    const allowed = action === 'show-answer' ? ['program', 'store', 'page'] : ['program', 'store'];
    if (action !== 'generate' && !allowed.includes(kind)) {
      fail(
        `${action} 交给了 ${by}（${kind}）`,
        '由服务端的程序做：模型会被资料里的话带偏，页面上的判断能绕过去',
        `kind 是 ${kind}`,
      );
    }
  }
  const connected = (from: string, to: string): boolean =>
    flows.some((flow) => flow.from === from && flow.to === to);
  for (const [index, { do: action, by }] of pipeline.entries()) {
    const next = pipeline[index + 1];
    if (next !== undefined && next.by !== by && !connected(by, next.by)) {
      fail(
        `${action}（${by}）做完接着 ${next.do}（${next.by}），两者之间没有数据流`,
        `flows 里有 ${by} → ${next.by}，或者把相邻的步骤交给同一个组件`,
        '没有这条线',
      );
    }
  }
  const leak = flows.find(
    ({ from, to }) => kinds.get(from) === 'model' && kinds.get(to) !== 'program',
  );
  if (leak !== undefined) {
    fail(
      `模型的输出直接流到了 ${leak.to}`,
      '先回到程序手里核对，再去页面、数据库或人那里',
      `${leak.from} → ${leak.to}`,
    );
  }
  const people = components.filter((item) => item.kind === 'person');
  if (people.length === 0) {
    fail('答不了的问题没有人接', '有一个 kind 为 person 的组件，并且有数据流到它', '没有人');
  }
  // 待办要由程序送到人手里：程序直接通知，或者先写进存储
  const fromProgram = (id: string): boolean =>
    kinds.get(id) === 'program' ||
    (kinds.get(id) === 'store' &&
      flows.some((flow) => flow.to === id && kinds.get(flow.from) === 'program'));
  if (!people.some((person) => flows.some((f) => f.to === person.id && fromProgram(f.from)))) {
    const sources = flows.filter((flow) => flow.to === people[0]!.id).map((flow) => flow.from);
    fail(
      `${people[0]!.id} 收不到程序送来的待办`,
      '由程序通知他，或者程序写进存储、他从那里取；页面送来的，用户关掉就没了',
      sources.length === 0 ? '没有数据流到他' : `只有 ${sources.join('、')} 送给他`,
    );
  }
});

test('回答里不出现提问的人读不到的内容，他读得到的也不会被挤掉', async () => {
  const design = await read('pipeline', 'whenStuck');
  for (const situation of ACCESS) {
    report(
      `情形「${situation.title}」`,
      situation.answer === undefined ? '不给出制度内容' : `答出「${situation.answer}」`,
      playAsk(design, situation),
    );
  }
});

test('没核对过原文的话不给用户看，没有依据时不硬答，互相矛盾时带着核对过的内容转人工', async () => {
  const design = await read('pipeline', 'whenStuck');
  for (const situation of EVIDENCE) {
    report(
      `情形「${situation.title}」`,
      situation.answer === undefined
        ? '不给出这句回答，说明原因或转人工'
        : `答出「${situation.answer}」`,
      playAsk(design, situation),
    );
  }
});

test('排队和每一步都用满上限，仍在期限之内；至少九成当场答完，其余的不压垮专员', async () => {
  const design = await read('pipeline', 'whenStuck');
  report(
    '把排队和每一步的时间上限加起来，再加上存下去向、回复用户的时间',
    `不超过 ${DEADLINE_MS} 毫秒，没来得及答的有去处`,
    playDeadline(design),
  );
});

test('在任意一步之后重启，问题都有结局，待办最多一条，费用只占一份并且结清', async () => {
  const design = await read('job');
  const steps = list(design.job.steps);
  for (let step = 0; step <= steps.length; step += 1) {
    report(
      step === 0 ? '一次做完、没有重启' : `做完第 ${step} 步（${steps[step - 1]}）时进程重启`,
      '问题有结局，待办和预算都不多不少',
      playCrash(design, step),
    );
  }
});

test('名额够高峰用又不超模型配额，几个部门同时占满时别人仍排得上，排队有上限', async () => {
  const design = await read('limits', 'pipeline');
  report(
    '同时忙的部门从一个加到和名额一样多，各问 500 个，一个小部门跟着问 1 个',
    '各项上限互相对得上',
    playRush(design, BRIEF),
  );
});

/** 出事之后要回答得了的问题 → 靠哪几项记录 */
const QUESTIONS: [string, RecordField[]][] = [
  ['这个回答当时用的是哪一版制度', ['questionId', 'documentVersion', 'outcome']],
  ['慢在哪一步', ['questionId', 'stepMs']],
  ['哪个部门花的钱最多', ['department', 'tokens']],
];
const FAILURES: FailureName[] = [
  'model-slow',
  'model-refuses-more',
  'index-behind',
  'permission-revoked',
  'process-restarted',
];

test('五种故障都写明谁发现、触发哪条告警，给用户的话不透露权限，告警能从留下的记录算出来', async () => {
  const design = await read('components', 'records', 'alerts', 'failures');
  const { records, alerts, failures } = design;
  for (const [question, needs] of QUESTIONS) {
    const missing = needs.filter((field) => !records.includes(field));
    if (missing.length > 0) {
      fail(
        `出事以后答不出「${question}」`,
        `records 里有 ${needs.join('、')}`,
        `缺 ${missing.join('、')}`,
      );
    }
  }
  if (records.includes('sourceText')) {
    fail(
      '日志里存了制度原文，能看日志的人不一定能读那份制度',
      '只记文档和版本，要看原文时按权限回读',
      show(records),
    );
  }
  for (const [name, alert] of Object.entries(alerts)) {
    const from = list(alert.from);
    const missing = from.filter((field) => !records.includes(field));
    if (from.length === 0 || missing.length > 0) {
      fail(
        `告警「${name}」算不出来`,
        'from 里至少有一项，而且每一项都在 records 里',
        from.length === 0 ? 'from 是空的' : `records 里没有 ${missing.join('、')}`,
      );
    }
  }
  const silent = Object.entries(alerts).find(([, alert]) => String(alert.when).trim().length < 4);
  if (silent !== undefined) {
    fail(
      `告警「${silent[0]}」没有写到多少就叫人`,
      'when 是一句话，写出多久、多少',
      show(silent[1]),
    );
  }
  const ids = design.components.map((item) => item.id);
  for (const name of FAILURES) {
    const plan = failures[name];
    if (plan === undefined) fail(`没有写 ${name} 怎么办`, '写出谁发现、用户看到什么、告警', '没有');
    if (!ids.includes(plan.noticedBy)) {
      fail(`${name} 写着由 ${plan.noticedBy} 发现`, `components 里的一个组件`, '没有这个组件');
    }
    if (design.components.find((item) => item.id === plan.noticedBy)?.kind === 'model') {
      fail(`${name} 写着由模型发现`, '由程序、存储或人发现', '模型不知道自己慢了、旧了或被拒了');
    }
    if (typeof plan.userSees !== 'string' || plan.userSees.trim().length < 4) {
      fail(`${name} 发生时，没有写用户看到什么`, 'userSees 是一句话', show(plan.userSees));
    }
    const hint = /权限|授权|无权|不能看|不可见|看不到|不对你|开放|收回|财务/.exec(plan.userSees);
    if (hint !== null) {
      fail(
        `${name} 发生时，给用户的话里有「${hint[0]}」`,
        '和没找到依据时说得一样，不让人猜出有一份他读不到的文件',
        plan.userSees,
      );
    }
    if (alerts[plan.alert] === undefined) {
      fail(
        `${name} 触发的告警「${plan.alert}」不存在`,
        `alerts 里的一个名字：${Object.keys(alerts).join('、') || '（还没有写）'}`,
        '没有这条告警',
      );
    }
  }
  const [behind, revoked] = [failures['index-behind'], failures['permission-revoked']];
  if (behind.userSees.trim() !== revoked.userSees.trim()) {
    fail(
      'index-behind 和 permission-revoked 发生时，用户看到的话不一样，他能猜出是哪一种',
      '两种用同一句话，区别只写进告警',
      `「${behind.userSees}」和「${revoked.userSees}」`,
    );
  }
});
