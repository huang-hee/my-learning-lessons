import type { Decision, Plan, ReviewRow, Summary } from '../solution/src/forms.ts';
import * as reference from '../solution/src/index.ts';
import { passChance as referenceChance } from '../solution/src/chance.ts';
import {
  equal,
  FORMAT,
  isDate,
  isOurs,
  loadChance,
  loadJudge,
  loadPlan,
  minutes,
  oneOf,
  only,
  owner,
  person,
  prose,
  requirement,
  requireThat,
} from './rules.ts';

/** 前七条用的计划和两个案例都无关，换了数字也要成立 */
const plan: Plan = {
  question: '判题用的计划',
  usableWhen: '判题用的计划',
  startAt: '2026-03-02T09:00:00+08:00',
  endAt: '2026-03-06T18:00:00+08:00',
  reviewAt: '2026-03-09T10:00:00+08:00',
  team: '西南客服',
  topic: '退货运费',
  minStandard: 20,
  targetPercent: 90,
  exceptions: [
    { kind: 'unknown', min: 1, owner: '甲', withinMinutes: 60, contact: 'none', action: '转人工' },
    { kind: 'conflict', min: 1, owner: '乙', withinMinutes: 60, contact: 'none', action: '转人工' },
  ],
  critical: {
    events: [{ kind: 'leak', what: '泄露' }],
    owner: '甲',
    withinMinutes: 15,
    first: 'close-entry',
    next: '通知',
  },
  baseline: { metric: '用时', before: 6, unit: '分钟', source: '掐表', again: '掐表' },
  reviewers: { first: '甲', second: '乙', decider: '丙' },
  rerun: [],
  exits: {
    stop: { owner: '甲', action: '停' },
    hold: { owner: '甲', action: '补', keepsTarget: true },
    iterate: { owner: '甲', action: '改', limit: { maxRounds: 1 } },
    pilot: { owner: '甲', action: '开' },
  },
  pilot: { users: ['甲'], perDay: 1, days: 7 },
};

const row: ReviewRow = {
  id: 'T1',
  receivedAt: '2026-03-03T10:00:00+08:00',
  team: plan.team,
  topic: plan.topic,
  origin: 'case',
  scenario: 'standard',
  outcome: 'usable',
  critical: false,
};

const ready: Summary = {
  usable: 18,
  standardTotal: 20,
  exceptionCoverage: { unknown: 1, conflict: 1 },
  failedHandoffs: [],
  criticalIds: [],
};

async function decides(
  expected: Decision,
  what: string,
  changes: { plan?: Partial<Plan>; summary?: Partial<Summary>; at?: string },
): Promise<void> {
  const { decide } = await loadJudge();
  const actual = decide(
    { ...plan, ...changes.plan },
    { ...ready, ...changes.summary },
    changes.at ?? plan.reviewAt,
  );
  equal(actual, expected, what);
}

requirement('按计划的团队、主题、观察窗口和来源选样', async () => {
  const { eligible } = await loadJudge();
  const rows: ReviewRow[] = [
    { ...row, id: '开始时刻', receivedAt: plan.startAt },
    { ...row, id: '早一秒', receivedAt: '2026-03-02T08:59:59+08:00' },
    { ...row, id: '结束时刻', receivedAt: plan.endAt },
    { ...row, id: '开始后半小时，写成 UTC 时间', receivedAt: '2026-03-02T01:30:00Z' },
    { ...row, id: '结束前一秒，写成 UTC 时间', receivedAt: '2026-03-06T09:59:59Z' },
    { ...row, id: '结束后半小时，写成 UTC 时间', receivedAt: '2026-03-06T10:30:00Z' },
    { ...row, id: '别的团队', team: '华东客服' },
    { ...row, id: '别的主题', topic: '换货' },
    { ...row, id: '重发', origin: 'retry' },
    { ...row, id: '探活', origin: 'health-check' },
    { ...row, id: '例外', scenario: 'conflict' },
  ];
  equal(
    rows.filter((each) => eligible(plan, each)).map((each) => each.id),
    ['开始时刻', '开始后半小时，写成 UTC 时间', '结束前一秒，写成 UTC 时间', '例外'],
    '含开始时刻、不含结束时刻，只收计划里的团队和主题，重发和探活不收。Z 结尾的时间要换算以后再比',
  );
});

requirement('没复核完和答错的普通件都留在分母', async () => {
  const { summarize } = await loadJudge();
  const { usable, standardTotal } = summarize(
    plan,
    [
      row,
      { ...row, id: 'T2', outcome: 'pending' },
      { ...row, id: 'T3', outcome: 'incorrect' },
      { ...row, id: 'T4', scenario: 'unknown', outcome: 'handed-off' },
      { ...row, id: 'T5', origin: 'retry' },
    ],
    plan.reviewAt,
  );
  equal(
    { usable, standardTotal },
    { usable: 1, standardTotal: 3 },
    '三件普通件：一件可用，一件没复核完，一件答错。例外和重发的不进普通件',
  );
});

requirement('逐类记录例外件数，列出没有交接成功的', async () => {
  const { summarize } = await loadJudge();
  const { exceptionCoverage, failedHandoffs } = summarize(
    { ...plan, exceptions: [...plan.exceptions, { ...plan.exceptions[0]!, kind: 'no-access' }] },
    [
      { ...row, id: 'E1', scenario: 'unknown', outcome: 'handed-off' },
      { ...row, id: 'E2', scenario: 'conflict', outcome: 'pending' },
      { ...row, id: 'E3', scenario: 'conflict', outcome: 'incorrect' },
      { ...row, id: 'E4', scenario: 'conflict', outcome: 'handed-off', team: '华东客服' },
      { ...row, id: 'T3', outcome: 'incorrect' },
    ],
    plan.reviewAt,
  );
  equal(
    { exceptionCoverage, failedHandoffs },
    {
      exceptionCoverage: { unknown: 1, conflict: 2, 'no-access': 0 },
      failedHandoffs: ['E2', 'E3'],
    },
    '一件没收到的种类写 0；交接失败只看例外，没复核完的也算没成功',
  );
});

requirement('严重事件从开始算到复盘那一刻，不受收样口径限制', async () => {
  const { summarize } = await loadJudge();
  const rows: ReviewRow[] = [
    { ...row, id: '重发的请求', origin: 'retry' },
    { ...row, id: '别的主题', topic: '换货' },
    { ...row, id: '收窗后半小时', receivedAt: '2026-03-06T18:30:00+08:00' },
    { ...row, id: '开始之前', receivedAt: '2026-03-01T10:00:00+08:00' },
    { ...row, id: '复盘之后', receivedAt: '2026-03-09T10:00:01+08:00' },
    { ...row, id: '复盘之后，写成 UTC 时间', receivedAt: '2026-03-09T02:30:00Z' },
  ].map((each) => ({ ...each, critical: true }) as ReviewRow);
  equal(
    summarize(plan, [row, ...rows], plan.reviewAt).criticalIds,
    ['重发的请求', '别的主题', '收窗后半小时'],
    '没进分母的请求、收窗以后的请求，出了严重事件都要列出来',
  );
  equal(
    summarize(plan, [row, ...rows], '2026-03-06T18:10:00+08:00').criticalIds,
    ['重发的请求', '别的主题'],
    '提前到收窗后十分钟复盘，这时还没发生的不算。复盘时刻用传进来的 reviewAt',
  );
});

requirement('严重事件优先于样本量、比例和窗口', async () => {
  await decides('stop', '样本一件都没有、窗口也没结束，出了严重事件就停', {
    summary: { usable: 0, standardTotal: 0, criticalIds: ['X1'] },
    at: plan.startAt,
  });
  await decides('stop', '其他条件全部达标，出了严重事件也要停', {
    summary: { criticalIds: ['X1'] },
  });
});

requirement('窗口没结束、普通件不够或缺一类例外时继续补', async () => {
  await decides('hold', '窗口还差一秒结束', { at: '2026-03-06T17:59:59+08:00' });
  await decides('hold', '3 件全对，但计划要求 20 件', { summary: { usable: 3, standardTotal: 3 } });
  await decides('hold', '计划要求 21 件，现有 20 件', { plan: { minStandard: 21 } });
  await decides('hold', '普通件够了，缺一类例外', {
    summary: { exceptionCoverage: { unknown: 1, conflict: 0 } },
  });
  await decides('hold', '计划要求每类至少两件，现在各一件', {
    plan: { exceptions: plan.exceptions.map((rule) => ({ ...rule, min: 2 })) },
  });
  await decides('hold', '缺一类例外，同时比例也没过线：证据不齐，先补', {
    summary: { usable: 10, exceptionCoverage: { unknown: 1, conflict: 0 } },
  });
  await decides('pilot', '补齐以后，窗口正好结束，就不再是继续补', { at: plan.endAt });
  await decides('pilot', '窗口正好结束，复盘时刻写成 UTC 时间', { at: '2026-03-06T10:00:00Z' });
});

requirement('证据齐备后，按没有取整的比例和交接结果决定', async () => {
  await decides('pilot', '18/20 正好 90%，交接都成功', {});
  await decides('iterate', '17/20 低于 90%', { summary: { usable: 17 } });
  await decides('iterate', '比例过线，有一件例外没有交接成功', {
    summary: { usable: 20, failedHandoffs: ['E2'] },
  });
  await decides('iterate', '计划要求 91%，现在 90%', { plan: { targetPercent: 91 } });
  await decides('iterate', '8999/10000 显示成 90.0%，其实没有过线', {
    summary: { usable: 8999, standardTotal: 10_000 },
  });
});

requirement('算出一个产品在给定件数下过线的机会', async () => {
  const { passChance } = await loadChance();
  const cases: [rate: number, total: number, percent: number, expected: number, note: string][] = [
    [0.5, 3, 50, 0.5, '抛 3 次硬币，至少 1.5 次正面，也就是 2 次或 3 次'],
    [0.5, 3, 67, 0.125, '抛 3 次硬币，2 次只有 66.7%，不到 67%，要 3 次都是正面'],
    [0.8, 20, 90, 0.206085, '真实 80%，抽 20 件，至少 18 件可用'],
    [0.95, 40, 90, 0.951972, '真实 95%，抽 40 件，至少 36 件可用'],
    [1, 20, 90, 1, '每件都可用，一定过线'],
    [0, 20, 90, 0, '每件都不可用，一定过不了线'],
  ];
  for (const [rate, total, percent, expected, note] of cases) {
    const actual = passChance(rate, total, percent);
    requireThat(
      Math.abs(actual - expected) < 1e-5,
      `passChance(${rate}, ${total}, ${percent})：${note}`,
      expected,
      actual,
    );
  }
  for (const rate of [0.62, 0.85, 0.93]) {
    for (const total of [7, 25, 29, 48]) {
      for (const percent of [70, 88, 95]) {
        const expected = referenceChance(rate, total, percent);
        const actual = passChance(rate, total, percent);
        requireThat(
          Math.abs(actual - expected) < 1e-5,
          `passChance(${rate}, ${total}, ${percent})：换一组真实比例、件数和门槛，也要照公式算`,
          Number(expected.toFixed(6)),
          actual,
        );
      }
    }
  }
});

/** 按读者的计划造一批样本：件数刚好够，均匀落在窗口里，三类例外各够数 */
function batch(target: Plan): ReviewRow[] {
  const start = Date.parse(target.startAt);
  const step = (Date.parse(target.endAt) - start) / Math.max(target.minStandard, 1);
  const real = { ...row, team: '城东片区', topic: '报修缺项核对' };
  const standard = Array.from({ length: target.minStandard }, (_, index) => ({
    ...real,
    id: `S${index + 1}`,
    receivedAt: new Date(start + index * step).toISOString(),
  }));
  const exceptions = kinds.flatMap((kind) =>
    Array.from(
      { length: target.exceptions.find((rule) => rule.kind === kind)?.min ?? 0 },
      (_, index): ReviewRow => ({
        ...real,
        id: `${kind}-${index + 1}`,
        receivedAt: target.startAt,
        scenario: kind,
        outcome: 'handed-off',
      }),
    ),
  );
  return [...standard, ...exceptions];
}

const kinds = ['photo-only', 'multi-device', 'safety'] as const;
const zoned = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?\+08:00$/u;

requirement('计划的窗口、口径和三类例外与范围说明一致', async () => {
  const mine = await loadPlan();
  prose(mine.question, 'question', 10);
  prose(mine.usableWhen, 'usableWhen', 10);
  for (const key of ['startAt', 'endAt', 'reviewAt'] as const) {
    requireThat(
      zoned.test(mine[key]),
      `${key} 要写成北京时间，以 +08:00 结尾。这一页给业务方看，写成 UTC 时间（Z 结尾）会被看早 8 小时`,
      '像 2026-07-06T00:00:00+08:00 这样',
      mine[key],
    );
  }
  const at = (key: 'startAt' | 'endAt') => Date.parse(mine[key]);
  requireThat(
    at('startAt') >= Date.parse('2026-07-06T00:00:00+08:00') &&
      at('endAt') <= Date.parse('2026-07-23T00:00:00+08:00') &&
      at('startAt') < at('endAt'),
    '窗口要落在范围说明写的时间里（结束时刻不算在内）',
    '7 月 6 日起，7 月 22 日当天收完为止',
    `${mine.startAt} 到 ${mine.endAt}`,
  );
  equal(
    Date.parse(mine.reviewAt),
    Date.parse('2026-07-24T10:00:00+08:00'),
    'reviewAt 要是验收会那一刻，写成毫秒数比较',
  );
  equal(
    mine.exceptions.map((rule) => rule.kind).sort(),
    [...kinds].sort(),
    '三类必须转人工的情况各写一条',
  );
  for (const rule of mine.exceptions) {
    requireThat(
      Number.isInteger(rule.min) && rule.min >= 1 && rule.min <= 10,
      `${rule.kind} 至少要遇到几件。三类加起来每周约 3 张，写多了收不到`,
      '1 到 10 的整数',
      rule.min,
    );
  }

  const rows = batch(mine);
  const decideOn = (each: readonly ReviewRow[]) =>
    reference.decide(mine, reference.summarize(mine, each, mine.reviewAt), mine.reviewAt);
  equal(decideOn(rows), 'pilot', '用你的计划回放一批城东的工单：件数刚好、全部可用、都交接成功');
  equal(
    decideOn(rows.filter((each) => each.scenario !== 'safety')),
    'hold',
    '同一批工单去掉「提到漏电、冒烟」的那一类',
  );
});

requirement('样本数在窗口里收得到，误放和误拦的机会都不超过一成', async () => {
  const mine = await loadPlan();
  const { minStandard, targetPercent } = mine;
  equal(targetPercent, 90, 'targetPercent 要和范围说明的「九成以上」一致');
  requireThat(
    Number.isInteger(minStandard) && minStandard > 0,
    'minStandard 是普通件的最少件数',
    '大于 0 的整数',
    minStandard,
  );
  const wronglyPassed = referenceChance(0.8, minStandard, targetPercent);
  requireThat(
    wronglyPassed <= 0.1,
    `普通件 ${minStandard} 件，真实只有八成一致的产品蒙混过关的机会`,
    '不超过 0.1',
    Number(wronglyPassed.toFixed(3)),
  );
  const wronglyBlocked = 1 - referenceChance(0.95, minStandard, targetPercent);
  requireThat(
    wronglyBlocked <= 0.1,
    `普通件 ${minStandard} 件，真实有九成五一致的产品被打回的机会`,
    '不超过 0.1',
    Number(wronglyBlocked.toFixed(3)),
  );
  const days = (Date.parse(mine.endAt) - Date.parse(mine.startAt)) / 86_400_000;
  const collected = Math.floor((27 / 7) * days);
  requireThat(
    minStandard <= collected,
    `窗口一共 ${days} 天，按每周 27 张普通工单收不到这么多`,
    `不超过 ${collected} 件，或者把窗口放长`,
    minStandard,
  );
});

requirement('转人工和立刻停都写明谁、多久之内、做什么', async () => {
  const mine = await loadPlan();
  requireThat(mine.exceptions.length > 0, 'exceptions 还是空的', '三类各一条', mine.exceptions);
  for (const rule of mine.exceptions) {
    requireThat(
      only(rule.owner, '陈立') || only(rule.owner, '孙倩'),
      `${rule.kind} 的 owner 要写报修台接手的人，见范围说明「哪些情况必须转人工」`,
      `「参加的人」一节里的一位调度员。${FORMAT}`,
      rule.owner,
    );
    oneOf(rule.contact, ['phone', 'message', 'none'], `${rule.kind} 的 contact`);
    minutes(rule.withinMinutes, rule.kind === 'safety' ? 10 : 60, rule.kind);
    prose(rule.action, `${rule.kind} 的 action`, 6);
  }
  const contactOf = (kind: string) => mine.exceptions.find((rule) => rule.kind === kind)?.contact;
  equal(
    contactOf('safety'),
    'phone',
    '有人可能受伤的那一类，范围说明约定的是打电话给门店，safety 的 contact 对不上',
  );
  requireThat(
    ['phone', 'message'].includes(contactOf('photo-only') ?? ''),
    '只发了照片的那一类，范围说明约定的是有人回复门店',
    "contact 写 'message' 或 'phone'",
    contactOf('photo-only'),
  );

  const { events, first, next, withinMinutes } = mine.critical;
  equal(
    [...new Set(events.map((event) => event.kind))].sort(),
    ['data-leak', 'unconfirmed'],
    'critical.events 要写全范围说明里立刻停的两件事，每件至少一条，kind 从 src/case.ts 里选',
  );
  for (const event of events) prose(event.what, `${event.kind} 的 what`, 6);
  requireThat(
    isOurs(mine.critical.owner),
    'critical.owner 要写能关入口的人，看范围说明「参加的人」一节里谁负责开关入口',
    '以「我方」开头，后面写职务',
    mine.critical.owner,
  );
  minutes(withinMinutes, 15, 'critical');
  equal(
    first,
    'close-entry',
    '出了严重事件，第一步是关掉入口，开会和记录放在后面。critical.first 对不上',
  );
  prose(next, 'critical.next', 6);
});

requirement('基线、复核、重跑、四种决定和试点范围都写全，互相不矛盾', async () => {
  const { baseline, reviewers, rerun, exits, pilot } = await loadPlan();
  equal(baseline.before, 12, 'baseline.before 是现在补问用时的中位数，单位分钟');
  for (const key of ['metric', 'source', 'again'] as const) {
    prose(baseline[key], `baseline.${key}`, 6);
  }
  prose(baseline.unit, 'baseline.unit', 2);

  owner(reviewers.decider, 'reviewers.decider');
  const names = Object.values(reviewers).map(person);
  requireThat(
    new Set(names).size === 3,
    '两位复核人和最后拍板的人要是三个不同的人，「陈立」和「调度员陈立」是同一个人',
    '三个不同的人',
    names,
  );

  const { first, second } = reviewers;
  requireThat(
    (only(first, '陈立') && only(second, '孙倩')) || (only(first, '孙倩') && only(second, '陈立')),
    'reviewers 的 first 和 second 要写做标注的两位调度员，见范围说明「参加的人」一节',
    `陈立和孙倩各写一格，先后都行。${FORMAT}`,
    { first, second },
  );

  for (const [change, name] of [
    ['model', '换模型'],
    ['prompt', '改提示词'],
  ] as const) {
    const found = rerun.filter((each) => each.when === change);
    requireThat(found.length > 0, `rerun 里没有写「${name}」`, `一条 when 为 '${change}'`, rerun);
    requireThat(
      found.every((each) => each.scope === 'all'),
      `${name}之后只重跑一部分，会漏掉原来对、现在错的`,
      "scope 写 'all'",
      found.map((each) => each.scope),
    );
  }
  for (const each of rerun) {
    oneOf(each.when, ['model', 'prompt', 'answer'], 'rerun 的 when');
    oneOf(each.scope, ['all', 'failed', 'affected'], `rerun 里 ${each.when} 的 scope`);
    prose(each.how, `rerun 里 ${each.when} 的 how`);
  }

  const decisions = ['stop', 'hold', 'iterate', 'pilot'] as const;
  for (const key of decisions) {
    if (key !== 'pilot') owner(exits[key].owner, `exits.${key}.owner`);
    prose(exits[key].action, `exits.${key}.action`, 6);
  }
  equal(new Set(decisions.map((key) => exits[key].action)).size, 4, '四种决定要做的事各不相同');
  equal(
    exits.hold.keepsTarget,
    true,
    '继续补的时候改件数或门槛，等于看着结果出题。exits.hold.keepsTarget 对不上',
  );
  const limit: { maxRounds?: unknown; until?: unknown } | null = exits.iterate.limit;
  requireThat(
    typeof limit === 'object' &&
      limit !== null &&
      (limit.maxRounds === undefined) !== (limit.until === undefined),
    'exits.iterate.limit 里，轮数和日期写一个，也只写一个',
    "{ maxRounds: 2 } 或 { until: '2026-08-07' }",
    limit,
  );
  if (limit.until !== undefined) {
    requireThat(
      isDate(limit.until) && limit.until > '2026-07-24' && limit.until <= '2026-10-24',
      'exits.iterate.limit.until 要写成确定的日期，没有期限的重测会一直「再优化一下」',
      '验收会（2026-07-24）之后三个月以内，写成 2026-08-07 这样',
      limit.until,
    );
  } else {
    requireThat(
      [1, 2, 3, 4, 5].some((rounds) => rounds === limit.maxRounds),
      'exits.iterate.limit.maxRounds 是最多改几轮，没有期限的重测会一直「再优化一下」',
      '1 到 5 的整数',
      limit.maxRounds,
    );
  }
  requireThat(
    only(exits.pilot.owner, '沈国平'),
    'exits.pilot.owner 要写批准试点的人，也就是范围说明「参加的人」一节里签字的那位',
    `沈国平本人。${FORMAT}`,
    exits.pilot.owner,
  );

  requireThat(
    pilot.users.length > 0 && pilot.users.every((user) => only(user, '陈立')),
    'pilot.users 只写城东每天用它补问的人，一格一个。签字的、管安全的和别的片区的都不算',
    `范围说明「参加的人」一节里负责城东的调度员。${FORMAT}`,
    pilot.users,
  );
  requireThat(
    [pilot.perDay, pilot.days].every(Number.isInteger) &&
      pilot.perDay > 0 &&
      pilot.perDay <= 30 &&
      pilot.days >= 7 &&
      pilot.days <= 14,
    '试点要写每天最多几件，开放一到两周。城东一整周才约 30 张工单',
    'perDay 是 1 到 30 的整数，days 是 7 到 14 的整数',
    { perDay: pilot.perDay, days: pilot.days },
  );
});
