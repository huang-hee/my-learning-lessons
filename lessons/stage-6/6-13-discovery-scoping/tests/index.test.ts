import { join } from 'node:path';
import type { Conflict, Evidence, Metric, Scenario, Scope } from '../solution/src/case.ts';
import type { measure } from '../solution/src/measure.ts';
import { exportWindow, type Ticket } from '../solution/src/tickets.ts';
import { answers, cites, flat, said, spokenMinutes, tickets, truth } from './materials.ts';
import {
  date,
  equal,
  fail,
  isOurs,
  isPerson,
  oneOf,
  owner,
  prose,
  requirement,
  requireThat,
  unique,
} from './rules.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');

/** 导入学习者的一个文件；文件本身有错时说清是哪个文件 */
async function load<T>(file: string, name: string): Promise<T> {
  let loaded: Record<string, unknown>;
  try {
    loaded = (await import(join(target, 'src', file))) as Record<string, unknown>;
  } catch (error) {
    fail(`src/${file} 没能加载，先改掉文件里的错误`, '可以导入的 TypeScript 文件', String(error));
  }
  if (loaded[name] === undefined)
    fail(`src/${file} 要导出 ${name}`, `export ${name}`, Object.keys(loaded));
  return loaded[name] as T;
}

/** 导入一张表，同时确认它是数组而且填了内容 */
async function loadRows<T>(file: string, name: string): Promise<T[]> {
  const rows = await load<T[]>(file, name);
  requireThat(
    Array.isArray(rows) && rows.length > 0,
    `src/${file} 的 ${name} 还是空的`,
    '至少一行',
    rows,
  );
  return rows;
}

async function evidenceById(): Promise<Map<string, Evidence>> {
  const rows = await loadRows<Evidence>('evidence.ts', 'evidence');
  unique(
    rows.map((row) => row.id),
    '证据编号不能重复',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

// ---------- 第 1 步：工单 ----------

const sample: Ticket = {
  id: 'T1',
  reportedAt: '2026-03-02 09:00',
  store: '甲店',
  category: '烤箱',
  channel: '群消息',
  text: '不热',
  followUps: 0,
  followUpMinutes: null,
  outcome: '已派单',
  duplicateOf: '',
  affectsBusiness: false,
};
const smallWindow = { from: '2026-03-02 09:00', to: '2026-03-03 09:00' };

async function measured(rows: Ticket[], window = exportWindow) {
  const run = await load<typeof measure>('measure.ts', 'measure');
  let result: ReturnType<typeof measure> | undefined;
  try {
    result = run(rows, window);
  } catch (error) {
    fail('measure 运行时抛出了错误', '返回统计结果', String(error));
  }
  if (typeof result !== 'object') fail('measure 要返回统计结果', 'Measures 对象', result);
  return result;
}

requirement('按时间窗口排除范围外和测试工单，重复报修占比的分子分母能重算', async () => {
  const small = await measured(
    [
      { ...sample, id: 'T1' },
      { ...sample, id: 'T2', reportedAt: '2026-03-03 08:59', duplicateOf: 'T1' },
      { ...sample, id: 'T3', reportedAt: '2026-03-03 09:00' },
      { ...sample, id: 'T4', reportedAt: '2026-03-02 08:59', outcome: '测试' },
      { ...sample, id: 'T5', outcome: '测试' },
      { ...sample, id: 'T6', reportedAt: '2026-03-02 20:00' },
    ],
    smallWindow,
  );
  equal(
    small.excluded,
    { outOfWindow: ['T3', 'T4'], tests: ['T5'] },
    '另一组工单：窗口是 3 月 2 日 09:00（含）到 3 月 3 日 09:00（不含），T3 正好在结束时刻，T4 早一分钟，T5 是测试',
  );
  equal(small.duplicates, { count: 1, of: 3 }, '另一组工单：有效报修是 T1、T2、T6，其中 T2 是重复');

  const real = await measured(tickets());
  equal(real.excluded, truth.excluded, '城东的导出：核对被排除的工单号');
  equal(real.duplicates, truth.duplicates, '城东的导出：重复报修 / 窗口内的有效报修');
});

requirement('需要补问的占比按去重后的工单算，没登记用时的不参与中位数并单独计数', async () => {
  const small = await measured(
    [
      { ...sample, id: 'T1', followUps: 1, followUpMinutes: 30 },
      { ...sample, id: 'T2', followUps: 2, followUpMinutes: 4 },
      { ...sample, id: 'T3', followUps: 2, followUpMinutes: null },
      { ...sample, id: 'T4', followUps: 1, followUpMinutes: 9 },
      { ...sample, id: 'T5', followUps: 3, followUpMinutes: 1, duplicateOf: 'T1' },
      { ...sample, id: 'T6' },
      { ...sample, id: 'T7', followUps: 1, followUpMinutes: 0 },
    ],
    smallWindow,
  );
  equal(small.followUp, { count: 5, of: 6 }, '另一组工单：去掉重复的 T5，剩 6 张，其中 5 张补问过');
  equal(
    small.followUpMinutes,
    { median: 6.5, counted: 4, missing: 1 },
    '另一组工单：登记过的用时是 30、4、9、0 分钟，T3 补问过但没有登记。登记成 0 分钟的要算进去，四个数取中间两个的平均',
  );
  const none = await measured([{ ...sample, followUps: 1 }], smallWindow);
  equal(
    none.followUpMinutes,
    { median: null, counted: 0, missing: 1 },
    '一张都没登记用时的时候，中位数是 null，不是 0',
  );

  const real = await measured(tickets());
  equal(real.followUp, truth.followUp, '城东的导出：需要补问的 / 去掉重复之后的工单');
  equal(real.followUpMinutes, truth.followUpMinutes, '城东的导出：补问用时的中位数和没登记的张数');
});

// ---------- 第 2 步：证据和矛盾 ----------

/** 只比文字，不比标点 */
const bare = (text: string) => text.replace(/[\s\p{P}]/gu, '');

requirement('六位受访者和主管邮件都有逐字引用，听来的话没有记成亲历', async () => {
  const rows = [...(await evidenceById()).values()];
  for (const row of rows) {
    const lines = answers().get(row.source);
    if (lines === undefined) fail(`证据 ${row.id} 的来源不存在`, [...answers().keys()], row.source);
    requireThat(
      flat(row.quote ?? '').length >= 6 &&
        lines.some((line) => flat(line).includes(flat(row.quote))),
      `证据 ${row.id} 的原话在 ${row.source} 里找不到。从受访者的同一段回答里逐字复制，访谈人的提问不能当证据`,
      `${row.source} 里连续的一段原文，至少 6 个字`,
      row.quote,
    );
    oneOf(row.kind, ['亲历', '转述', '意愿'], `证据 ${row.id} 的 kind`);
    prose(row.shows, `证据 ${row.id} 的 shows`);
    const [shows, quote] = [bare(row.shows), bare(row.quote)];
    requireThat(
      !lines.some((line) => bare(line).includes(shows)) &&
        !(shows.includes(quote) && shows.length - quote.length < 4),
      `证据 ${row.id} 的 shows 把原话又抄了一遍`,
      '用自己的话写这句话能支持什么判断',
      row.shows,
    );
    if (cites(row, said.half)) {
      requireThat(
        row.kind === '转述',
        `证据 ${row.id} 说的是听来的数字，说话的人没有自己数过`,
        '转述',
        row.kind,
      );
    }
  }
  unique(
    rows.map((row) => row.shows),
    '每条证据的 shows 要写各自能支持的判断',
  );
  const missing = [...answers().keys()].filter((source) =>
    rows.every((row) => row.source !== source),
  );
  equal(missing, [], '每位受访者和邮件都至少要有一条引用，下面这些还没有');
});

requirement('两处互相矛盾的说法都记下来：能用数据查清的写出数字，查不清的有人去核对', async () => {
  const evidence = await evidenceById();
  const conflicts = await loadRows<Conflict>('evidence.ts', 'conflicts');
  for (const row of conflicts) {
    requireThat(
      row.sides?.length === 2 && row.sides.every((id) => evidence.has(id)),
      `「${row.topic}」的 sides 要写两条证据的编号`,
      '两个能在 evidence 里找到的编号',
      row.sides,
    );
    oneOf(row.status, ['已查清', '待核对'], `「${row.topic}」的 status`);
    prose(row.finding, `「${row.topic}」的 finding`);
    owner(row.owner, `「${row.topic}」的 owner`);
    date(row.due, `「${row.topic}」的 due`);
  }
  const sides = (row: Conflict) => row.sides.map((id) => evidence.get(id)!);

  const half = conflicts.filter((row) => sides(row).some((side) => cites(side, said.half)));
  if (half.length === 0)
    fail(
      '主管对重复报修占比的说法，和别人的说法、工单都对不上，还没有记成矛盾',
      '一条矛盾，其中一边引用「一半以上」那句话',
      conflicts.map((row) => row.topic),
    );
  const settled = half.filter((row) => sides(row).some((side) => cites(side, said.merged)));
  const duplicate = settled.find((row) => row.status === '已查清') ?? settled[0];
  if (duplicate === undefined) {
    const echo = half.find((row) => sides(row).every((side) => cites(side, said.half)));
    const shown = echo ?? half[0]!;
    fail(
      echo
        ? `「${echo.topic}」的两边是同一个说法：区域经理是听主管说的，不能互相印证，也不算矛盾`
        : `「${shown.topic}」引用了「一半以上」，另一边却没有说重复报修实际有多少`,
      '另一边引用处理重复报修的人怎么说',
      sides(shown).map((side) => `${side.source}：${side.quote}`),
    );
  }
  equal(duplicate.status, '已查清', `「${duplicate.topic}」能从工单导出数出来`);
  equal(
    duplicate.settledBy,
    { metric: 'duplicates', ...truth.duplicates },
    `「${duplicate.topic}」要写出查清它的数字：指标、分子和分母`,
  );

  const arrival = conflicts.find((row) =>
    [said.fourHours, said.eightHours].every((passages) =>
      sides(row).some((side) => cites(side, passages)),
    ),
  );
  if (arrival === undefined)
    fail(
      '影响营业的工单多久到场，两个人说的小时数不一样，还没有记成矛盾',
      '一条矛盾，两边各引用一个人说的小时数',
      conflicts.map((row) => row.topic),
    );
  requireThat(
    arrival.status === '待核对' && arrival.settledBy === undefined,
    `「${arrival.topic}」现有材料查不清：两个人都说合同这样写，但材料里没有合同`,
    '待核对，不写 settledBy',
    { status: arrival.status, settledBy: arrival.settledBy },
  );
  requireThat(
    isPerson(arrival.owner, '方琴'),
    `「${arrival.topic}」要由能拿出合同的人去核对，谁手上有合同，访谈里说过`,
    '合同在谁手上就写谁',
    arrival.owner,
  );
});

// ---------- 第 3 步：场景评估 ----------

async function loadScenarios(): Promise<Scenario[]> {
  const rows = await loadRows<Scenario>('assessment.ts', 'scenarios');
  unique(
    rows.map((row) => row.id),
    '场景编号不能重复',
  );
  return rows;
}

const options = {
  reads: ['报修文字', '报修照片', '保修表', '结算单', '发票'],
  writes: ['派单', '结算签字', '付款'],
  level: ['低', '中', '高'],
  decision: ['首轮', '补证据', '否决'],
  answer: ['换入', '排后续', '不做'],
};

const label = (row: Scenario) => `场景 ${row.id}「${row.name}」`;
const writesMoney = (row: Scenario) =>
  row.writes.includes('结算签字') || row.writes.includes('付款');

requirement('邮件里的三件事都有评估，每个场景引用得到证据', async () => {
  const evidence = await evidenceById();
  const scenarios = await loadScenarios();
  for (const row of scenarios) {
    requireThat(
      row.evidence.length > 0 && row.evidence.every((id) => evidence.has(id)),
      `${label(row)}引用的证据要能在 evidence.ts 里找到`,
      [...evidence.keys()],
      row.evidence,
    );
    prose(row.name, `场景 ${row.id} 的 name`);
    prose(row.user, `${label(row)}的 user`, 2);
    for (const read of row.reads) oneOf(read, options.reads, `${label(row)}的 reads`);
    for (const write of row.writes) oneOf(write, options.writes, `${label(row)}的 writes`);
    oneOf(row.decision, options.decision, `${label(row)}的 decision`);
    oneOf(row.difficulty.level, options.level, `${label(row)}的 difficulty.level`);
    prose(row.reason, `${label(row)}的 reason`);
    prose(row.difficulty.because, `${label(row)}的 difficulty.because`);
    if ('unknown' in row.value) prose(row.value.unknown, `${label(row)}的 value.unknown`);
    owner(row.next.owner, `${label(row)}的 next.owner`);
    date(row.next.due, `${label(row)}的 next.due`);
    prose(row.next.action, `${label(row)}的 next.action`);
  }
  unique(
    scenarios.map((row) => row.reason),
    '每个场景的 reason 要写各自的理由',
  );

  const photo = scenarios.filter((row) => row.reads.includes('报修照片'));
  const dispatch = scenarios.filter((row) => row.writes.includes('派单'));
  for (const [ask, found, hint] of [
    ['看照片判断故障', photo, 'reads 里有「报修照片」'],
    ['自动派单', dispatch, 'writes 里有「派单」'],
    ['结算审核', scenarios.filter(writesMoney), 'writes 里有「结算签字」或「付款」'],
  ] as const) {
    if (found.length === 0)
      fail(`主管在邮件里要的「${ask}」还没有评估`, `一个${hint}的场景`, scenarios.map(label));
  }
  requireThat(
    photo.some((row) => !dispatch.includes(row)) || dispatch.some((row) => !photo.includes(row)),
    '看照片和自动派单写成了同一个场景。卡住它们的原因不同，要分开评估',
    '两个场景',
    photo.map(label),
  );
});

requirement('首轮只有一个场景，它不直接改业务数据，价值里的数字能从工单重算', async () => {
  const evidence = await evidenceById();
  const scenarios = await loadScenarios();
  const first = scenarios.filter((row) => row.decision === '首轮');
  requireThat(first.length === 1, '首轮只排一个场景', '1 个', first.map(label));
  equal(first[0]!.writes, [], `${label(first[0]!)}排在首轮，只能给建议、由人确认`);
  if ('unknown' in first[0]!.value)
    fail(
      `${label(first[0]!)}排在首轮，价值要算得出来`,
      '每周件数、每件分钟数、可省比例',
      first[0]!.value,
    );

  const counts: Record<Metric, number> = {
    reports: truth.duplicates.of,
    duplicates: truth.duplicates.count,
    originals: truth.followUp.of,
    followUp: truth.followUp.count,
  };
  for (const row of scenarios) {
    if ('unknown' in row.value) continue;
    const { weekly, minutes, saveable, weakest } = row.value;
    oneOf(weekly.metric, Object.keys(counts), `${label(row)}的 weekly.metric`);
    equal(
      weekly.count,
      counts[weekly.metric],
      `${label(row)}的每周件数按 ${weekly.metric} 从导出重算`,
    );
    const onlyFollowUp = () =>
      equal(
        weekly.metric,
        'followUp',
        `${label(row)}的每件分钟数是补问花的时间，没有补问的工单不花这份时间，weekly 要用需要补问的件数`,
      );
    const quote = evidence.get(minutes.from)?.quote;
    if (quote === undefined) {
      requireThat(
        ['补问用时', 'followUpMinutes'].includes(minutes.from),
        `${label(row)}的每件分钟数要写来源`,
        '「补问用时」，或一条证据的编号',
        minutes.from,
      );
      equal(
        minutes.each,
        truth.followUpMinutes.median,
        `${label(row)}的每件分钟数用补问用时的中位数`,
      );
      onlyFollowUp();
    } else {
      const spoken = spokenMinutes(quote);
      if (spoken === undefined)
        fail(
          `${label(row)}的每件分钟数引用了 ${minutes.from}，这句话没有说用了多少分钟`,
          '引用的那一段原话里有分钟数',
          quote,
        );
      requireThat(
        minutes.each >= spoken.low && minutes.each <= spoken.high,
        `${label(row)}的每件分钟数和 ${minutes.from} 的原话「${spoken.said}」对不上`,
        spoken.low === spoken.high ? spoken.low : `${spoken.low} 到 ${spoken.high} 之间`,
        minutes.each,
      );
      if (spoken.about === 'followUp') onlyFollowUp();
    }
    requireThat(
      saveable.low > 0 && saveable.low < saveable.high && saveable.high <= 1,
      `${label(row)}的可省比例还没试过，写成一个范围`,
      '0 < low < high ≤ 1',
      { low: saveable.low, high: saveable.high },
    );
    prose(saveable.basis, `${label(row)}的 saveable.basis`);
    prose(weakest, `${label(row)}的 weakest`);
  }
});

requirement('碰到合规或权限限制的场景没有进首轮，并引用了提出限制的人', async () => {
  const evidence = await evidenceById();
  const scenarios = await loadScenarios();
  const mustCite = (row: Scenario, passages: Parameters<typeof cites>[1], why: string) => {
    const quotes = row.evidence.flatMap((id) => evidence.get(id) ?? []);
    requireThat(
      quotes.some((quote) => cites(quote, passages)),
      `${label(row)}${why}`,
      `引用 ${[...new Set(passages.map(([source]) => source))].join(' 或 ')} 说这件事的那一段`,
      quotes.map((quote) => `${quote.source}：${quote.quote}`),
    );
  };
  let checked = 0;
  for (const row of scenarios) {
    if (row.reads.includes('报修照片')) {
      checked += 1;
      requireThat(
        row.decision !== '首轮',
        `${label(row)}要读没打码的照片，不能排进首轮`,
        '否决或补证据',
        row.decision,
      );
      mustCite(row, said.photoLimit, '不能进首轮，为什么照片不行要引用出来');
    }
    if (writesMoney(row)) {
      checked += 1;
      equal(row.decision, '否决', `${label(row)}碰到了审计要求，补多少证据都不能做`);
      mustCite(row, said.moneyLimit, '被否决，是谁提出的限制要引用出来');
    }
    if (row.writes.includes('派单')) {
      checked += 1;
      requireThat(
        row.decision !== '首轮',
        `${label(row)}要直接派单，试点账号只有读权限`,
        '否决或补证据',
        row.decision,
      );
      mustCite(row, said.dispatchLimit, '会直接派单，谁不同意要引用出来');
    }
    if (row.decision === '首轮') {
      requireThat(
        row.reads.length > 0,
        `${label(row)}排在首轮，reads 却是空的，看不出要用哪些数据、要谁允许`,
        '系统要读的数据',
        row.reads,
      );
      const allowed = '是谁允许的、有什么条件要引用出来';
      const reconciles = row.reads.some((read) => read === '结算单' || read === '发票');
      if (reconciles) mustCite(row, said.reconcileAllowed, `要读结算单或发票，${allowed}`);
      if (!reconciles || row.reads.includes('报修文字'))
        mustCite(row, said.textAllowed, `要读${row.reads.join('、')}，${allowed}`);
    }
  }
  requireThat(
    checked >= 3,
    '照片、派单、结算这三类有限制的场景要先评估',
    '至少 3 个有限制的场景',
    scenarios.map(label),
  );
});

// ---------- 第 4 步：范围说明 ----------

const loadScope = () => load<Scope>('scope.ts', 'scope');

requirement('范围、不做和验收互相对得上', async () => {
  const scope = await loadScope();
  const scenarios = await loadScenarios();
  const decisionOf = new Map(scenarios.map((row) => [row.id, row.decision]));
  prose(scope.goal, 'scope.goal');
  requireThat(
    scope.includes.length > 0,
    '范围说明还没有写做什么',
    'includes 至少一项',
    scope.includes,
  );
  requireThat(
    scope.excludes.length > 0,
    '范围说明还没有写不做什么',
    'excludes 至少一项',
    scope.excludes,
  );
  unique(
    scope.includes.map((row) => row.id),
    'includes 的编号不能重复',
  );

  for (const row of scope.includes) {
    prose(row.item, `includes 里 ${row.id} 的 item`);
    equal(
      decisionOf.get(row.scenario),
      '首轮',
      `「${row.item}」写进了要做的，它对应的场景 ${row.scenario} 应当排在首轮`,
    );
    requireThat(
      scope.acceptance.some((check) => check.covers === row.id),
      `「${row.item}」没有验收标准，做完了没法确认`,
      `acceptance 里有一条 covers 为 ${row.id}`,
      scope.acceptance.map((check) => check.covers),
    );
  }
  for (const check of scope.acceptance) {
    requireThat(
      scope.includes.some((row) => row.id === check.covers),
      `验收 ${check.id} 对应的范围不存在，等于多答应了一件事`,
      scope.includes.map((row) => row.id),
      check.covers,
    );
  }

  for (const out of scope.excludes) {
    prose(out.item, 'excludes 的 item', 2);
    prose(out.reason, `不做「${out.item}」的 reason`);
    const same = scope.includes.find((row) => {
      const [a, b] = [bare(row.item), bare(out.item)];
      return a === b || (Math.min(a.length, b.length) >= 6 && (a.includes(b) || b.includes(a)));
    });
    if (same) fail('同一件事既在做什么里，又在不做什么里', '只写在一边', out.item);
    if (out.scenario !== undefined) {
      const decision = decisionOf.get(out.scenario);
      requireThat(
        decision !== undefined && decision !== '首轮',
        `不做「${out.item}」对应的场景 ${out.scenario} 要在评估表里，并且不是首轮`,
        '否决或补证据的场景编号',
        decision,
      );
    }
  }
  const unanswered = scenarios.filter(
    (row) => row.decision !== '首轮' && scope.excludes.every((out) => out.scenario !== row.id),
  );
  equal(
    unanswered.map(label),
    [],
    '评估过但这次不做的场景，要在 excludes 里写明，否则对方会以为都做',
  );
});

requirement('每项依赖、验收和变更都有负责人、日期和可以核对的数字', async () => {
  const scope = await loadScope();
  for (const [name, rows] of [
    ['needs', scope.needs],
    ['acceptance', scope.acceptance],
    ['changes', scope.changes],
    ['assumptions', scope.assumptions],
  ] as const) {
    requireThat(rows.length > 0, `范围说明的 ${name} 还是空的`, '至少一项', rows);
  }
  for (const row of scope.assumptions) {
    prose(row.item, 'assumptions 的 item');
    prose(row.ifWrong, `假设「${row.item}」的 ifWrong`);
  }
  for (const row of scope.acceptance) {
    prose(row.sample, `验收 ${row.id} 的 sample`);
    owner(row.signer, `验收 ${row.id} 的 signer`);
    date(row.due, `验收 ${row.id} 的 due`);
    const { atLeast, outOf } = row.pass;
    requireThat(
      Number.isInteger(atLeast) &&
        Number.isInteger(outOf) &&
        outOf >= 10 &&
        atLeast * 2 >= outOf &&
        atLeast <= outOf,
      `验收 ${row.id} 要写清多少件里至少过多少件，连一半都不用过就等于没有要求`,
      '两个整数，outOf 至少 10，atLeast 在 outOf 的一半和 outOf 之间',
      row.pass,
    );
  }
  requireThat(
    scope.acceptance.some((row) => !isOurs(row.signer)),
    '验收全由我方签字，等于自己给自己判卷',
    '至少一条的 signer 是客户那边的人',
    scope.acceptance.map((row) => row.signer),
  );
  const lastCheck = scope.acceptance
    .map((row) => row.due)
    .sort()
    .at(-1)!;
  for (const row of scope.needs) {
    prose(row.item, 'needs 的 item');
    owner(row.owner, `「${row.item}」的 owner`);
    date(row.due, `「${row.item}」的 due`);
    requireThat(
      row.due <= lastCheck,
      `「${row.item}」给得比最后一次验收还晚`,
      `不晚于 ${lastCheck}`,
      row.due,
    );
  }
  for (const row of scope.changes) {
    prose(row.ask, 'changes 的 ask');
    oneOf(row.answer, options.answer, `变更「${row.ask}」的 answer`);
    prose(row.cost, `变更「${row.ask}」的 cost`);
    owner(row.decider, `变更「${row.ask}」的 decider`);
    date(row.due, `变更「${row.ask}」的 due`);
  }
  const settlement = scope.changes.filter((row) => /结算|维修费|付款/u.test(row.ask));
  requireThat(
    settlement.length > 0,
    '主管在邮件里追加了维修费的结算审核，changes 里要正面回应',
    '一条 ask 写着「结算」或「维修费」的变更',
    scope.changes.map((row) => row.ask),
  );
  requireThat(
    settlement.some((row) => row.answer !== '换入'),
    '结算审核在评估表里已经否决，changes 里却答应换入，两份文档互相矛盾',
    '不做，或排后续',
    settlement.map((row) => `${row.ask}：${row.answer}`),
  );
  owner(scope.owners.client, 'owners.client');
  requireThat(
    !isOurs(scope.owners.client),
    'owners.client 要写客户那边的人',
    '客户方的姓名',
    scope.owners.client,
  );
  requireThat(
    isOurs(scope.owners.delivery),
    'owners.delivery 写我方谁负责',
    '以「我方」开头，后面写职务',
    scope.owners.delivery,
  );
});
