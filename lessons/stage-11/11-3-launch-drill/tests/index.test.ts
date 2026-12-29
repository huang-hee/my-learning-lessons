import { test } from 'vitest';
import type {
  DrillEvent,
  DrillRecord,
  Phase,
  Policy,
  Sample,
  Verdict,
} from '../solution/src/types.ts';
import {
  attempt,
  BROKEN,
  brokenAfterFault,
  checkActions,
  checkWindows,
  drill,
  fail,
  FakeLab,
  kinds,
  load,
  otherPlan,
  plan,
  policy,
  show,
  windowEvent,
} from './support.ts';

const sample = (at: number, rest: Partial<Sample> = {}): Sample => ({
  at,
  version: 'v2',
  status: 200,
  ttftMs: 20,
  completed: true,
  ...rest,
});

test('只统计指定版本在这段时间里结束的请求，开头那一刻算，结尾那一刻不算', async () => {
  const { summarize } = await load.window();
  const samples = [
    sample(999),
    sample(1000),
    sample(1500, { version: 'v1' }),
    sample(1999),
    sample(2000),
    sample(1200),
  ];
  const range = { version: 'v2', from: 1000, to: 2000 };
  const stats = attempt('summarize 出错了', () => summarize(samples, range));
  if (stats.requests !== 3) {
    fail(
      'v2 的请求在 999、1000、1200、1999、2000 结束，另有一个 v1 的请求，统计 [1000, 2000)',
      'requests 是 3：1000、1200、1999 这三个',
      show(stats),
    );
  }
  if (stats.version !== 'v2' || stats.from !== 1000 || stats.to !== 2000) {
    fail('返回的窗口没有写清统计的是哪一段', 'version、from、to 和传入的一样', show(stats));
  }
});

test('5xx、连不上和说到一半断掉都算失败，4xx 不算；没有请求时失败率是 null', async () => {
  const { summarize } = await load.window();
  const range = { version: 'v2', from: 0, to: 100 };
  const of = (...items: Partial<Sample>[]) =>
    attempt('summarize 出错了', () =>
      summarize(
        items.map((item) => sample(10, item)),
        range,
      ),
    );
  const cases: [string, Partial<Sample>, number][] = [
    ['返回 503', { status: 503, completed: false }, 1],
    ['连不上，代理记成 502', { status: 502, ttftMs: null, completed: false }, 1],
    ['状态码 200，说到一半断了', { completed: false }, 1],
    ['返回 400，是调用方的请求不对', { status: 400, completed: false }, 0],
    ['返回 429，是调用方发得太快', { status: 429, completed: false }, 0],
    ['完整的回复', {}, 0],
  ];
  for (const [title, item, failures] of cases) {
    const stats = of(item, {}, {}, {});
    if (stats.failures !== failures || stats.errorRate !== failures / 4) {
      fail(
        `4 个请求，3 个完整，另一个${title}`,
        `failures 是 ${failures}，errorRate 是 ${failures / 4}`,
        show(stats),
      );
    }
  }
  const empty = of();
  if (empty.requests !== 0 || empty.errorRate !== null) {
    fail('这段时间一个请求都没有', 'requests 是 0，errorRate 是 null', show(empty));
  }
});

test('首字时间的 P95 只用成功的请求算，没有成功的请求时是 null', async () => {
  const { summarize } = await load.window();
  const range = { version: 'v2', from: 0, to: 1000 };
  // 顺序打乱，还要有两位数和三位数：按字符串排序会排错
  const values = Array.from({ length: 20 }, (_, index) => ((index * 7) % 20) * 10 + 10);
  const good = values.map((ttftMs) => sample(1, { ttftMs }));
  const bad = [
    ...Array.from({ length: 5 }, () => sample(2, { status: 503, ttftMs: 1, completed: false })),
    ...Array.from({ length: 5 }, () => sample(2, { ttftMs: 9000, completed: false })),
    // 4xx 不算失败，也不算成功：几毫秒就拒绝，混进来会让首字时间变好看
    ...Array.from({ length: 80 }, () => sample(2, { status: 429, ttftMs: 2, completed: false })),
  ];
  const stats = attempt('summarize 出错了', () => summarize([...bad, ...good], range));
  if (stats.ttftP95Ms !== 190) {
    fail(
      '20 个成功的请求，首字时间是 10、20……200；另有 10 个失败的，首字 1 或 9000，80 个 429，首字 2',
      '从小到大排，取第 ceil(20 × 0.95) = 19 个，是 190',
      show(stats.ttftP95Ms),
    );
  }
  const none = attempt('summarize 出错了', () => summarize(bad, range));
  if (none.ttftP95Ms !== null) {
    fail('10 个请求失败，80 个 429，没有一个成功', 'ttftP95Ms 是 null', show(none.ttftP95Ms));
  }
});

const stats = (requests: number, failures: number, ttftP95Ms: number | null) => ({
  version: 'v2',
  from: 0,
  to: 1000,
  requests,
  failures,
  errorRate: requests === 0 ? null : failures / requests,
  ttftP95Ms,
});

function checkVerdicts(
  judge: (value: ReturnType<typeof stats>, rule: typeof policy) => Verdict,
  cases: [string, ReturnType<typeof stats>, Verdict][],
  rule: Policy = policy,
): void {
  for (const [title, value, expected] of cases) {
    const actual = attempt('judge 出错了', () => judge(value, rule));
    if (actual !== expected) fail(title, `判为 ${expected}`, show(actual));
  }
}

test('窗口的请求数不到下限判为 thin；够数时失败率和首字时间有一项超过上限就是 breach，刚好等于上限仍是 ok', async () => {
  const { judge } = await load.decide();
  checkVerdicts(judge, [
    ['下限是 5 个请求，窗口里一个都没有', stats(0, 0, null), 'thin'],
    ['下限是 5 个请求，窗口里 4 个，全部成功', stats(4, 0, 20), 'thin'],
    ['下限是 5 个请求，窗口里 4 个，全部失败', stats(4, 4, null), 'thin'],
    ['下限是 5 个请求，窗口里正好 5 个，全部成功', stats(5, 0, 20), 'ok'],
  ]);
  checkVerdicts(
    judge,
    [
      ['policy.minRequests 换成 8，窗口里 7 个', stats(7, 0, 20), 'thin'],
      ['policy.minRequests 换成 8，窗口里 8 个', stats(8, 0, 20), 'ok'],
    ],
    otherPlan.policy,
  );
  checkVerdicts(judge, [
    ['失败率上限 5%，100 个里失败 6 个', stats(100, 6, 20), 'breach'],
    ['首字 P95 上限 500，一个都没失败，P95 是 501', stats(100, 0, 501), 'breach'],
    ['100 个全部失败，所以没有首字时间', stats(100, 100, null), 'breach'],
    ['失败率正好 5%，P95 正好 500', stats(100, 5, 500), 'ok'],
  ]);
  checkVerdicts(
    judge,
    [
      ['policy 的上限换成 20% 和 900，失败率 20%，P95 是 900', stats(100, 20, 900), 'ok'],
      ['policy 的失败率上限换成 20%，失败率 21%', stats(100, 21, 20), 'breach'],
      ['policy 的首字上限换成 900，P95 是 901', stats(100, 0, 901), 'breach'],
    ],
    otherPlan.policy,
  );
});

test('连续几个窗口都超标才回滚，连续几个都达标才放量，中间断开就重新数', async () => {
  const { decide } = await load.decide();
  const rule = { ...policy, breachWindows: 2, okWindows: 3 };
  const slower = { ...policy, breachWindows: 4, okWindows: 1 };
  const cases: [Verdict[], string, Policy?][] = [
    [[], 'wait'],
    [['breach'], 'wait'],
    [['breach', 'breach'], 'rollback'],
    [['ok', 'ok', 'ok', 'breach'], 'wait'],
    [['ok', 'ok', 'ok', 'breach', 'breach'], 'rollback'],
    [['breach', 'ok', 'breach'], 'wait'],
    [['breach', 'thin', 'breach'], 'wait'],
    [['ok', 'ok'], 'wait'],
    [['ok', 'ok', 'ok'], 'promote'],
    [['ok', 'ok', 'thin', 'ok'], 'wait'],
    [['breach', 'ok', 'ok', 'ok'], 'promote'],
    [['breach', 'breach', 'breach'], 'wait', slower],
    [['breach', 'breach', 'breach', 'breach'], 'rollback', slower],
    [['breach', 'ok'], 'promote', slower],
  ];
  for (const [verdicts, expected, current = rule] of cases) {
    const actual = attempt('decide 出错了', () => decide(verdicts, current));
    if (actual !== expected) {
      fail(
        `连续 ${current.breachWindows} 个超标回滚，连续 ${current.okWindows} 个达标放量，窗口依次是 ${verdicts.join('、') || '（还没有）'}`,
        expected,
        show(actual),
      );
    }
  }
});

type Append = (record: DrillRecord, event: DrillEvent) => DrillRecord;

const EVENTS = {
  publish: (at: number): DrillEvent => ({ kind: 'publish', at, version: 'v2', percent: 10 }),
  window: (at: number): DrillEvent => windowEvent(at, 'v1', 'ok'),
  fault: (at: number): DrillEvent => ({ kind: 'fault', at, version: 'v2', fault: 'cut' }),
  rollback: (at: number): DrillEvent => ({
    kind: 'rollback',
    at,
    from: 'v2',
    to: 'v1',
    reason: '连续超标',
  }),
  recover: (at: number): DrillEvent => ({ kind: 'recover', at }),
  close: (at: number): DrillEvent => ({ kind: 'close', at, actions: plan.actions }),
};

const COMPLETE: DrillEvent[] = [
  EVENTS.publish(0),
  windowEvent(1000, 'v2', 'ok'),
  windowEvent(2000, 'v2', 'ok'),
  EVENTS.fault(2000),
  windowEvent(3000, 'v2', 'breach'),
  windowEvent(4000, 'v2', 'breach'),
  EVENTS.rollback(4000),
  windowEvent(5000, 'v1', 'ok'),
  windowEvent(6000, 'v1', 'ok'),
  EVENTS.recover(6000),
  EVENTS.close(6000),
];

const emptyRecord = (): DrillRecord => ({
  id: 'drill-1',
  owner: '小林',
  stable: 'v1',
  candidate: 'v2',
  policy,
  phase: 'planned',
  events: [],
});

/** 依次记下这些事件，本来应该全部接受 */
function build(append: Append, events: readonly DrillEvent[], record = emptyRecord()): DrillRecord {
  return events.reduce(
    (current, event) =>
      attempt(`${current.phase} 阶段记 ${event.kind}，应该接受`, () => append(current, event)),
    record,
  );
}

/** 应当拒绝：抛错，并且传进来的记录没有变 */
function mustReject(append: Append, record: DrillRecord, event: DrillEvent, why: string): void {
  const before = show(record);
  let result: unknown;
  try {
    result = append(record, event);
  } catch {
    if (show(record) !== before) {
      fail(`拒绝 ${event.kind} 的时候改动了原来的记录`, '原来的记录一个字都不变', show(record));
    }
    return;
  }
  fail(why, '抛出错误', `接受了，记录变成 ${show((result as DrillRecord | undefined)?.phase)}`);
}

test('演练记录只接受当前阶段允许的事件，拒绝时原来的记录不变', async () => {
  const { append } = await load.record();
  const paths: Record<Phase, { events: DrillEvent[]; allowed: (keyof typeof EVENTS)[] }> = {
    planned: { events: [], allowed: ['publish'] },
    released: {
      events: COMPLETE.slice(0, 1),
      allowed: ['publish', 'window', 'fault', 'rollback'],
    },
    degraded: { events: COMPLETE.slice(0, 4), allowed: ['window', 'rollback'] },
    rolled_back: { events: COMPLETE.slice(0, 9), allowed: ['window', 'recover'] },
    recovered: { events: COMPLETE.slice(0, 10), allowed: ['close'] },
    closed: { events: COMPLETE, allowed: [] },
  };
  for (const [phase, { events, allowed }] of Object.entries(paths)) {
    const record = build(append, events);
    if (record?.phase !== phase) {
      fail(
        `依次记下 ${events.map((event) => event.kind).join('、') || '（没有事件）'}`,
        `phase 是 ${phase}`,
        show(record?.phase),
      );
    }
    for (const kind of Object.keys(EVENTS) as (keyof typeof EVENTS)[]) {
      const event = EVENTS[kind](7000);
      if (!allowed.includes(kind)) {
        mustReject(append, record, event, `${phase} 阶段不应该接受 ${kind}`);
        continue;
      }
      const before = show(record);
      const next = attempt(`${phase} 阶段应该接受 ${kind}`, () => append(record, event));
      if (show(record) !== before) {
        fail(`记 ${kind} 时改动了传进来的记录`, '返回一份新的记录', '原来的记录变了');
      }
      if (show(next?.events) !== show([...events, event])) {
        fail(`${phase} 阶段记下 ${kind}`, '新事件加在 events 末尾，前面的都保留', show(next));
      }
    }
  }
});

test('时间倒退的事件会被拒绝，回滚的目标只能是演练开始前的版本', async () => {
  const { append } = await load.record();
  const released = build(append, COMPLETE.slice(0, 2));
  mustReject(append, released, EVENTS.rollback(999), '上一个事件在 1000，又记了一个 999 的回滚');
  attempt('上一个事件在 1000，再记一个同一时刻的回滚', () =>
    append(released, EVENTS.rollback(1000)),
  );
  for (const to of ['v2', 'v0']) {
    const event: DrillEvent = { kind: 'rollback', at: 1000, from: 'v2', to, reason: '超标' };
    mustReject(append, released, event, `演练前是 v1，发布的是 v2，却记了一次回滚到 ${to}`);
  }
});

test('回滚之后没有连续达标的窗口，不能记成恢复', async () => {
  const { append } = await load.record();
  const rolledBack = COMPLETE.slice(0, 7); // 在 4000 回滚
  const rejected: [string, DrillEvent[]][] = [
    ['回滚后一个窗口都没看', []],
    ['回滚后只有一个窗口达标，要求是连续两个', [windowEvent(5000, 'v1', 'ok')]],
    [
      '回滚后一个达标、一个超标',
      [windowEvent(5000, 'v1', 'ok'), windowEvent(6000, 'v1', 'breach')],
    ],
    [
      '回滚后两个窗口的请求都不到下限',
      [windowEvent(5000, 'v1', 'thin'), windowEvent(6000, 'v1', 'thin')],
    ],
    [
      '两个达标的窗口统计的是回滚之前的请求',
      [windowEvent(5000, 'v1', 'ok', 2000), windowEvent(6000, 'v1', 'ok', 3000)],
    ],
    [
      '两个达标的窗口统计的都是已经撤下来的 v2',
      [windowEvent(5000, 'v2', 'ok'), windowEvent(6000, 'v2', 'ok')],
    ],
  ];
  for (const [why, windows] of rejected) {
    const record = build(append, [...rolledBack, ...windows]);
    mustReject(append, record, EVENTS.recover(7000), why);
  }
  const healed = build(append, [
    ...rolledBack,
    windowEvent(5000, 'v1', 'breach'),
    windowEvent(6000, 'v1', 'ok'),
    windowEvent(7000, 'v1', 'ok'),
  ]);
  attempt('回滚后先超标一次，再连续达标两次，应该能记成恢复', () =>
    append(healed, EVENTS.recover(7000)),
  );

  const strict = { ...emptyRecord(), policy: { ...policy, okWindows: 3 } };
  const twice = build(append, COMPLETE.slice(0, 9), strict);
  mustReject(append, twice, EVENTS.recover(7000), 'policy.okWindows 换成 3，只有两个窗口达标');
  attempt('policy.okWindows 换成 3，三个窗口达标，应该能记成恢复', () =>
    append(append(twice, windowEvent(7000, 'v1', 'ok')), EVENTS.recover(7000)),
  );
});

test('审计从头重放每个事件，指出缺少的证据和不合规则的地方', async () => {
  const { audit } = await load.record();
  const of = (events: DrillEvent[], phase: Phase = 'closed'): DrillRecord => ({
    ...emptyRecord(),
    phase,
    events,
  });
  const run = (record: DrillRecord): string[] => {
    const problems = attempt('audit 出错了', () => audit(structuredClone(record)));
    return Array.isArray(problems)
      ? problems
      : fail('audit 的返回值不对', '返回问题的数组', show(problems));
  };
  const clean = run(of(COMPLETE));
  if (clean.length > 0) fail('一份完整的记录', '没有问题，返回 []', show(clean));

  const without = (kind: DrillEvent['kind']) => COMPLETE.filter((event) => event.kind !== kind);
  const forged = COMPLETE.map((event) =>
    event.kind === 'window' && event.at === 5000
      ? { ...event, stats: { ...event.stats, failures: 60, errorRate: 0.6 } }
      : event,
  );
  const broken: [string, DrillRecord][] = [
    ['只发布了，还没有结束', of(COMPLETE.slice(0, 1), 'released')],
    ['删掉了 fault', of(without('fault'))],
    ['删掉了 rollback', of(without('rollback'))],
    ['删掉了 close，phase 仍写着 closed', of(without('close'))],
    [
      '删掉了回滚前超标的窗口',
      of(COMPLETE.filter((event) => event.kind !== 'window' || event.verdict !== 'breach')),
    ],
    [
      '删掉了回滚后的窗口',
      of(COMPLETE.filter((event) => event.kind !== 'window' || event.at < 5000)),
    ],
    [
      '把注入故障的时间改到发布之前',
      of(COMPLETE.map((event) => (event.kind === 'fault' ? { ...event, at: -1 } : event))),
    ],
    ['一个窗口失败率 60%，结论却写着 ok', of(forged)],
  ];
  const quiet = [windowEvent(4000, 'v2', 'ok'), windowEvent(5000, 'v2', 'ok')];
  const healed = [windowEvent(6000, 'v1', 'ok'), windowEvent(7000, 'v1', 'ok')];
  const ending = [EVENTS.rollback(5000), ...healed, EVENTS.recover(7000), EVENTS.close(7000)];
  broken.push(
    ['事件都齐了，phase 却写着 released', of(COMPLETE, 'released')],
    [
      '放量时有一个窗口碰巧超标；注入故障以后，窗口一直达标，还是回滚了',
      of([
        EVENTS.publish(0),
        windowEvent(1000, 'v2', 'breach'),
        windowEvent(2000, 'v2', 'ok'),
        windowEvent(3000, 'v2', 'ok'),
        EVENTS.fault(3000),
        ...quiet,
        ...ending,
      ]),
    ],
    [
      '注入故障以后，v2 的窗口一直达标，超标的是 v1 的窗口',
      of([...COMPLETE.slice(0, 4), windowEvent(4000, 'v1', 'breach'), ...quiet, ...ending]),
    ],
  );
  const loose = { ...of(forged), policy: { ...policy, maxErrorRate: 0.7 } };
  const accepted = run(loose);
  if (accepted.length > 0) {
    fail('policy 的失败率上限换成 70%，一个窗口失败率 60%', '达标，返回 []', show(accepted));
  }
  for (const [title, record] of broken) {
    if (run(record).length === 0) fail(title, '至少指出一个问题', '返回 []，当成证据齐全');
  }
});

function noMistakes(lab: FakeLab): void {
  if (lab.mistakes.length > 0) {
    fail('演练的动作顺序不对', '等就绪、放流量、切回、再停掉新版本', lab.mistakes.join('；'));
  }
}

const percents = (lab: FakeLab): string =>
  lab.shifts.map(({ percent }) => `${percent}%`).join(' → ') || '一直是 0%';

test('新版本就绪以后才切流量，一档连续达标了才放到下一档', async () => {
  const healthy = new FakeLab({ readyAfterMs: 2000, behave: brokenAfterFault() });
  await drill(healthy);
  noMistakes(healthy);
  if (percents(healthy) !== '10% → 50% → 0%') {
    fail('计划是先放 10%，再放 50%，最后切回', '10% → 50% → 0%', percents(healthy));
  }
  const [first, second] = healthy.shifts;
  if ((second?.at ?? 0) - (first?.at ?? 0) < 2000) {
    fail(
      '每个窗口 1 秒，连续 2 个达标才能放到下一档',
      '10% 至少停留 2000 毫秒',
      `停留了 ${(second?.at ?? 0) - (first?.at ?? 0)} 毫秒`,
    );
  }

  // 按另一份计划算，新版本是达标的：失败率约 10%，首字 700 毫秒
  const other = new FakeLab(
    {
      readyAfterMs: 7000,
      behave: (version, lab) =>
        version === 'green' && lab.injectedAt === null
          ? { ttftMs: 700, completed: lab.time % 100 !== 0 }
          : brokenAfterFault()(version, lab),
    },
    otherPlan,
  );
  const { record } = await drill(other);
  noMistakes(other);
  if (percents(other) !== '5% → 20% → 60% → 0%') {
    fail(
      '换一份计划：plan.steps 是 5、20、60，上限也放宽了',
      '5% → 20% → 60% → 0%',
      percents(other),
    );
  }
  const fault = record.events.find((event) => event.kind === 'fault');
  if (other.injected !== 'slow' || fault?.fault !== 'slow') {
    fail('plan.fault 是 slow', '注入 slow，也记下 slow', show([other.injected, fault?.fault]));
  }
  const close = record.events.find((event) => event.kind === 'close');
  if (show(close?.actions) !== show(otherPlan.actions)) {
    fail('演练走完了', 'close 里写着 plan.actions', show(close?.actions));
  }
  const stay = (other.shifts[1]?.at ?? 0) - (other.shifts[0]?.at ?? 0);
  if (stay < 6000) {
    fail('窗口换成 2 秒，连续 3 个达标', '5% 至少停留 6000 毫秒', `停留了 ${stay} 毫秒`);
  }

  const bad = new FakeLab({ behave: (version) => (version === 'v2' ? BROKEN : {}) });
  await drill(bad);
  noMistakes(bad);
  if (percents(bad) !== '10% → 0%') {
    fail('新版本一上线就坏了，10% 这一档连续超标', '10% → 0%，不再放量', percents(bad));
  }
  if (bad.injectedAt !== null) {
    fail('新版本自己已经坏了', '直接切回，不再注入故障', '仍然调用了 lab.inject');
  }
});

test('注入故障后等监控判定才切回，切回之后的请求连续达标才算恢复', async () => {
  // 故障过 2.5 秒才显出来；切回以后，旧版本又坏了 3 秒
  const lab = new FakeLab({
    behave: (version, scene) => {
      const back = scene.percent === 0 && scene.injectedAt !== null ? scene.switchedBackAt : null;
      if (version === 'v1') return back !== null && scene.time <= back + 3000 ? BROKEN : {};
      return brokenAfterFault(2500)(version, scene);
    },
  });
  const { record, failure } = await drill(lab);
  noMistakes(lab);
  const injectedAt = lab.injectedAt;
  if (injectedAt === null) return fail('两档都放完了', '调用 lab.inject 注入故障', '没有注入');
  const waited = (lab.switchedBackAt ?? 0) - injectedAt;
  if (waited < 4000) {
    fail(
      '故障在注入后 2.5 秒才显出来，之后要连续 2 个窗口超标',
      '注入 4 秒以后才切回',
      `${waited} 毫秒就切回了`,
    );
  }
  const recovered = record.events.find((event) => event.kind === 'recover');
  if (recovered === undefined || failure !== null) {
    return fail(
      '旧版本 3 秒后恢复正常',
      '记下 recover，failure 是 null',
      `${kinds(record)}；failure 是 ${show(failure)}`,
    );
  }
  const healing = recovered.at - (lab.switchedBackAt ?? 0);
  if (healing < 5000) {
    fail(
      '切回后旧版本又坏了 3 秒，之后要连续 2 个窗口达标',
      '切回 5 秒以后才记恢复',
      `${healing} 毫秒就记了恢复`,
    );
  }
  const order = [...new Set(record.events.map((event) => event.kind))].join('、');
  if (order !== 'publish、window、fault、rollback、recover、close') {
    fail('演练走完以后，记录里要有每一步', '最后一个事件是 close', kinds(record));
  }
});

test('记录里的发布、故障和回滚与实际做的一致，窗口的数字能用那段时间里的实际请求重新算出来', async () => {
  for (const current of [plan, otherPlan]) {
    // 每 25 个请求里有一个没说完，低于上限
    const lab = new FakeLab(
      {
        behave: (version, scene) => ({
          completed: scene.time % 250 !== 0,
          ...brokenAfterFault(500)(version, scene),
        }),
      },
      current,
    );
    const { record } = await drill(lab);
    noMistakes(lab);
    checkActions(lab, record);
    checkWindows(lab, record);
  }
});

/** 看满 maxWindows 个窗口还没有结论，就切回 */
async function checkNoDecision(): Promise<void> {
  const scenes: [string, FakeLab, string][] = [];
  for (const maxWindows of [10, 4]) {
    const current = { ...plan, maxWindows };
    scenes.push(
      [
        '每秒只有 10 个请求，v2 的窗口都不到下限',
        new FakeLab({ everyMs: 100 }, current),
        '10% → 0%',
      ],
      ['注入的故障一直没有显出来', new FakeLab({}, current), '10% → 50% → 0%'],
    );
  }
  for (const [title, lab, expected] of scenes) {
    const { record } = await drill(lab);
    noMistakes(lab);
    if (percents(lab) !== expected) fail(title, expected, percents(lab));
    // 从最后一次放量或注入故障算起
    const start = record.events.findLastIndex(({ kind }) => kind === 'publish' || kind === 'fault');
    const watched = record.events
      .slice(start)
      .filter((event) => event.kind === 'window' && event.stats.version === 'v2').length;
    if (watched !== lab.plan.maxWindows) {
      fail(title, `看满 ${lab.plan.maxWindows} 个 v2 的窗口就切回`, `看了 ${watched} 个`);
    }
    const scene = `${title}，看满 ${lab.plan.maxWindows} 个窗口没有结论`;
    const rollback = record.events.find((event) => event.kind === 'rollback');
    const reason: unknown = rollback?.reason;
    if (typeof reason !== 'string' || reason.trim() === '') {
      fail(
        scene,
        '切回时记下 rollback，reason 写着为什么切回',
        rollback === undefined ? `没有 rollback：${kinds(record)}` : `reason 是 ${show(reason)}`,
      );
    }
    if (!lab.stopped) {
      fail(scene, '切回旧版本以后，也要停掉新版本', '没有调用 lab.stop');
    }
  }
}

test('看满 maxWindows 个窗口没有结论、没有就绪、中途出错或没有恢复时，都切回旧版本、停掉新版本，记录带回来；没有结论的原因写在 rollback 的 reason 里，其余写在 failure 里', async () => {
  await checkNoDecision();
  const check = async (title: string, lab: FakeLab, needPublish: boolean, needStop = true) => {
    const { record, failure } = await drill(lab);
    noMistakes(lab);
    if (typeof failure !== 'string' || failure === '') {
      fail(title, 'failure 写着没有走完的原因', show(failure));
    }
    if (!lab.started) fail(title, '先调用 lab.start 启动新版本', '没有启动');
    if (lab.percent !== 0) fail(title, '流量回到旧版本', `新版本还有 ${lab.percent}% 的流量`);
    if (needStop && !lab.stopped) fail(title, '停掉新版本', '没有调用 lab.stop');
    if (needPublish && !record.events.some((event) => event.kind === 'publish')) {
      fail(title, '出错之前记下的事件都还在', kinds(record));
    }
    if (needPublish && !record.events.some((event) => event.kind === 'rollback')) {
      fail(title, '切回旧版本时记下 rollback', kinds(record));
    }
    if (record.events.some((event) => event.kind === 'recover')) {
      fail(title, '不能记成恢复', kinds(record));
    }
  };
  await check('新版本的进程一启动就退出', new FakeLab({ startFails: true }), false, false);
  await check('等就绪的时候监控连不上', new FakeLab({ brokenAtPercent: 0 }), false);
  await check('新版本过了 60 秒才就绪，最多等 5 秒', new FakeLab({ readyAfterMs: 60_000 }), false);
  await check('放到 50% 的时候监控连不上', new FakeLab({ brokenAtPercent: 50 }), true);
  await check(
    '切回以后旧版本一直没有恢复',
    new FakeLab({ behave: (_version, lab) => (lab.injectedAt === null ? {} : BROKEN) }),
    true,
  );
});
