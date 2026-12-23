import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type * as BlueprintModule from '../solution/src/blueprint.ts';
import type {
  Edge,
  Feature,
  Handler,
  Layer,
  NeedId,
  SituationId,
} from '../solution/src/blueprint.ts';
import type * as Module from '../solution/src/index.ts';
import type { Plan, Saved, View } from '../solution/src/index.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { ownerOf, restore, accepts, documentPath } = (await import(
  join(target, 'src/index.ts')
)) as typeof Module;
const { needs, placements, situations, handlers, sketch, mayDepend } = (await import(
  join(target, 'src/blueprint.ts')
)) as typeof BlueprintModule;

/** 指到学习者文件里的某一行；写法变了找不到时只说文件名 */
function at(file: string, pattern: RegExp): string {
  const path = join(target, file);
  const lines = existsSync(path) ? readFileSync(path, 'utf8').split('\n') : [];
  const index = lines.findIndex((line) => pattern.test(line));
  return index < 0 ? file : `${file} 第 ${index + 1} 行`;
}

function whereIs(name: string): string {
  return at('src/index.ts', new RegExp(`\\b(function|const|let)\\s+${name}\\b`));
}

function fail(why: string, expected: string, actual: string): never {
  throw new Error(`${why}\n期望：${expected}\n实际：${actual}`);
}

interface Wrong {
  where: string;
  expected: string;
  actual: string;
}

/** 填错的逐项说理由，不直接给答案；还空着的只点名 */
function failEach(why: string, wrong: readonly Wrong[], empty: readonly string[] = []): void {
  if (wrong.length === 0 && empty.length === 0) return;
  const shown = wrong.slice(0, 3);
  const more = wrong.length - shown.length;
  const listed =
    empty.slice(0, 3).join('；') + (empty.length > 3 ? `；以及另外 ${empty.length - 3} 项` : '');
  fail(
    why,
    [
      ...shown.map(({ where, expected }) => `${where}：${expected}`),
      ...(empty.length > 0 ? [`填上还空着的：${listed}`] : []),
    ].join('；'),
    [
      ...shown.map(({ actual }) => actual),
      ...(more > 0 ? [`另有 ${more} 项也不对`] : []),
      ...(empty.length > 0 ? [`${empty.length} 项还没填`] : []),
    ].join('；'),
  );
}

function check(actual: unknown, expected: unknown, hint: string): void {
  if (!isDeepStrictEqual(actual, expected)) {
    fail(hint, JSON.stringify(expected), JSON.stringify(actual));
  }
}

const current: View = { account: 'xin', runId: 'run_24', visit: 4 };
const saved: Saved = {
  account: current.account,
  runId: current.runId,
  lastSeq: 13,
  rows: ['已接收', '等待确认'],
};
const empty = { rows: [], events: '/v1/runs/run_24/events?after=0' };

function attempt<T>(action: string, expected: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${action}\n期望：${expected}\n实际：提前抛错（${reason}）`, { cause: error });
  }
}

function restorePlan(view: View, snapshot: Saved | undefined, scene: string): Plan {
  return attempt(scene, '返回当前任务的可修改行和事件地址', () => restore(view, snapshot));
}

function appendProbe(rows: string[]): void {
  attempt('在新面板追加一行', '新面板的数组可修改，且与其他面板和旧快照独立', () =>
    rows.push('新行'),
  );
}

/** 学习者在 blueprint.ts 里填这一项的位置；needs 和 situations 里的同名行后面是文字，要跳过 */
function entry(id: string): string {
  const pattern = new RegExp(`^\\s*${id}\\s*:\\s*(null|\\{|'(gateway|projection|feature|app)'|$)`);
  return `${at('src/blueprint.ts', pattern)} ${id}`;
}

/** 归位表里还没填的项。只写了一半也算没填，说清缺的是哪个字段 */
function missing(field: 'feature' | 'layer'): string[] {
  const ids = Object.keys(needs) as NeedId[];
  return ids.filter((id) => !placements[id]?.[field]).map((id) => `${entry(id)} 的 ${field}`);
}

/** 每条需求该放哪层，以及放错时给出的判断依据。写成数组的，两种放法都成立 */
const layerOf: Record<NeedId, [Layer | readonly Layer[], string]> = {
  runLink: ['url', '同事拿到链接就要打开它，这个选择得写在链接里'],
  timeline: ['stream', '它由一个个事件累积出来，断线后要从最后的序号接着算'],
  replayAt: ['transient', '关掉回放就该消失，不需要写到任何能保留的地方'],
  density: ['preference', '它是这台电脑上长期有效的个人选择，和具体哪次运行无关'],
  sessionList: ['server', '另一台设备会改它，要以服务端返回的整份列表为准'],
  question: ['draft', '服务端还不知道它，刷新丢了用户就得重写'],
  answer: ['stream', '它由一个个事件累积出来，刷新后要能重放'],
  citation: ['url', '收到邮件的人点开就要看到那一版，库、文档和版本得写在链接里'],
  pending: [
    ['stream', 'server'],
    '同事随时会处理掉一条，要以服务端的事实为准：从各个任务的事件里算出来，或者向服务端要整份清单',
  ],
  editedArgs: ['draft', '服务端还不知道它，切走再回来丢了用户就得重改'],
  submitting: ['transient', '请求有了结果它就没用了，保留下来反而会锁死按钮'],
  canvas: ['draft', '服务端还不知道它，刷新丢了用户就得重新摆'],
  nodeState: ['stream', '它跟着运行的事件变，和时间线读的是同一批事实'],
  skillSwitch: ['server', '它对整个团队生效，别的管理员也会改'],
  logFilter: ['url', '接工单的人点开就要看到同样的筛选结果，条件得写在链接里'],
};

function checkLayers(why: string, ...layers: Layer[]): void {
  const ids = Object.keys(needs) as NeedId[];
  const wrong = ids.flatMap((id): Wrong[] => {
    const actual = placements[id]?.layer;
    const [answer, reason] = layerOf[id];
    const accepted = [answer].flat();
    if (!actual || accepted.includes(actual)) return [];
    // 放错的需求算在它本来该去的那一组，以及被它误占的那一组
    if (![actual, ...accepted].some((layer) => layers.includes(layer))) return [];
    return [
      {
        where: entry(id),
        expected: `「${needs[id]}」：${reason}`,
        actual: `${id} 放在 '${actual}'`,
      },
    ];
  });
  failEach(why, wrong, missing('layer'));
}

test('要用链接打开的内容放地址栏，其余需求不占地址栏', () => {
  checkLayers('地址栏只放「别人拿到链接也该看到」的选择', 'url');
});

test('服务端说了算的内容按读法分成请求缓存和事件流投影', () => {
  checkLayers('一次请求能取回整份的进请求缓存，要靠逐个事件累积的进投影', 'server', 'stream');
});

test('只属于本机的内容按寿命分成草稿、偏好和临时状态', () => {
  checkLayers('先问刷新后该不该还在，再问丢了用户要不要重做', 'draft', 'preference', 'transient');
});

test('15 条需求都归到负责它的功能模块', () => {
  // 正在生成的回答既属于对话，也属于这次运行，两种归法都说得通
  const owners: Record<NeedId, readonly Feature[]> = {
    runLink: ['run'],
    timeline: ['run'],
    replayAt: ['run'],
    density: ['run'],
    sessionList: ['session'],
    question: ['session'],
    answer: ['session', 'run'],
    citation: ['session'],
    pending: ['approval'],
    editedArgs: ['approval'],
    submitting: ['approval'],
    canvas: ['flow'],
    nodeState: ['flow'],
    skillSwitch: ['extension'],
    logFilter: ['diagnostics'],
  };
  const duties: Record<Feature, string> = {
    session: '负责会话、提问和引用原文的模块',
    run: '负责一次运行的过程和回放的模块',
    approval: '负责人工确认的模块',
    flow: '负责流程画布的模块',
    extension: '负责规则、Skill 和插件的模块',
    diagnostics: '负责排障的模块',
  };
  const ids = Object.keys(owners) as NeedId[];
  const wrong = ids.flatMap((id): Wrong[] => {
    const actual = placements[id]?.feature;
    if (!actual || owners[id].includes(actual)) return [];
    const duty = duties[owners[id][0]!];
    return [
      { where: entry(id), expected: `「${needs[id]}」归${duty}`, actual: `${id} 归在 '${actual}'` },
    ];
  });
  failEach('按「这项能力改了，哪个模块要跟着改」归类', wrong, missing('feature'));
});

test('事件流里的 8 种情况交给正确的一层处理', () => {
  const expected: Record<SituationId, [Handler, string]> = {
    heartbeat: ['gateway', '它只说明连接还活着，上面几层不该知道有这回事'],
    dropped: ['gateway', '重连是连接的事，上面几层只会看到事件晚来了一会儿'],
    malformed: [
      'gateway',
      '不合契约的数据要在进门时拦下，不能让后面每一层都防一遍；拦下以后报告序号，不悄悄丢掉',
    ],
    duplicate: [
      'projection',
      '访问层记的是「收到的最后序号」，只用来续传；这一条有没有算进状态，要看「已应用的最后序号」',
    ],
    gap: ['projection', '缺没缺，要拿「已应用的最后序号」去比；它只报告缺口，重新订阅交给别人'],
    approval: ['projection', '事件改变运行状态，时间线、画布和徽标都要用同一个结果'],
    late: ['feature', '连接和序号都没问题，只有知道「现在是第几次打开」的地方能判断它过期'],
    expired: ['app', '访问层认出 401 并上报；清掉页面、回登录页要离开当前模块，由最外层统一做'],
  };
  const ids = Object.keys(expected) as SituationId[];
  const wrong = ids.flatMap((id): Wrong[] => {
    const actual = handlers[id];
    const [handler, reason] = expected[id];
    if (!actual || actual === handler) return [];
    return [
      {
        where: entry(id),
        expected: `「${situations[id]}」：${reason}`,
        actual: `${id} 交给了 '${actual}'`,
      },
    ];
  });
  failEach(
    '问一句「要判断这件事，需要知道什么」，谁手里有就交给谁',
    wrong,
    ids.filter((id) => !handlers[id]).map(entry),
  );
});

test('草图里 5 条违反边界的依赖都被拒绝，合法依赖不误报', () => {
  const banned = new Set([
    'flow → run',
    'ui → gateway',
    'projection → gateway',
    'contracts → ui',
    'extension → app',
    'run → approval',
    'gateway → projection',
    'gateway → session',
    'platform → contracts',
    'ui → contracts',
    'contracts → projection',
    'projection → run',
  ]);
  const others: Edge[] = [
    { from: 'run', to: 'approval', why: '时间线直接渲染审批表单' },
    { from: 'gateway', to: 'projection', why: '收到事件就改投影' },
    { from: 'gateway', to: 'session', why: '请求完直接刷新会话列表' },
    { from: 'platform', to: 'contracts', why: '存储接口认识运行的类型' },
    { from: 'ui', to: 'contracts', why: '徽标组件接收整个运行对象' },
    { from: 'contracts', to: 'projection', why: '契约里引用投影结果的类型' },
    { from: 'projection', to: 'run', why: '投影读时间线的展开状态' },
    { from: 'app', to: 'gateway', why: '启动时创建访问层' },
    { from: 'projection', to: 'contracts', why: '读事件的类型' },
    { from: 'flow', to: 'ui', why: '用按钮和弹层' },
    { from: 'extension', to: 'contracts', why: '读 Skill 的类型' },
  ];
  const line = at('src/blueprint.ts', /\b(function|const|let)\s+mayDepend\b/);
  const wrong = [...sketch, ...others].flatMap(({ from, to, why }): Wrong[] => {
    const expected = !banned.has(`${from} → ${to}`);
    const actual = attempt(`${line} mayDepend('${from}', '${to}')`, String(expected), () =>
      mayDepend(from, to),
    );
    if (actual === expected) return [];
    return [
      {
        where: `mayDepend('${from}', '${to}')（${why}）`,
        expected: expected ? '返回 true' : '返回 false',
        actual: `${from} → ${to} 返回 ${String(actual)}`,
      },
    ];
  });
  failEach(`${line} mayDepend：依赖只能从上层指向下层，同一层互不依赖`, wrong);
});

test('路由持有选中任务，任务状态归 Agent 服务，原文归知识库，折叠状态归详情面板', () => {
  const line = `${whereIs('ownerOf')} ownerOf`;
  for (const [fact, owner, reason] of [
    ['selectedRun', 'router', '链接要能打开它，刷新后也不能变'],
    ['status', 'agent', '页面不能自行宣告任务做完了没有'],
    ['evidence', 'knowledge', '原文由知识库按版本保存，页面只是读一份'],
    ['expanded', 'panel', '只影响这一处怎么显示，不用告诉别人'],
  ] as const) {
    check(ownerOf(fact), owner, `${line}('${fact}')：${reason}`);
  }
});

test('仅复用同账号同任务的快照并从已应用序号之后续传', () => {
  const rows = Object.freeze([...saved.rows]);
  const plan = restorePlan(current, Object.freeze({ ...saved, rows }), '恢复匹配的快照');
  check(
    plan,
    { rows, events: '/v1/runs/run_24/events?after=13' },
    `${whereIs('restore')} restore：lastSeq 是已经处理的序号，不能按可见行数计算`,
  );
  if (plan.rows === rows) {
    fail(
      `${whereIs('restore')} restore：新面板的数组必须与旧快照独立`,
      'rows 是一个新数组，内容和快照相同',
      'rows 就是快照里的那个数组，新面板追加一行会改到快照',
    );
  }
  appendProbe(plan.rows);
  check(
    plan.rows,
    [...saved.rows, '新行'],
    `${whereIs('restore')} restore：检查追加的行是否留在新面板`,
  );
  check(rows, saved.rows, `${whereIs('restore')} restore：新面板应能追加行，不要修改旧快照`);
  check(
    restorePlan(current, { ...saved, lastSeq: 5, rows: [] }, '恢复没有可见行的快照'),
    { rows: [], events: '/v1/runs/run_24/events?after=5' },
    `${whereIs('restore')} restore：没有可见行也可能已经处理过事件`,
  );
});

test('没有快照、换任务或换账号，都从零重放，不带旧行和旧游标', () => {
  const first = restorePlan(current, undefined, '没有快照时打开当前任务');
  check(first, empty, `${whereIs('restore')} restore：不要把尚未读取的第一个事件也跳过`);
  appendProbe(first.rows);
  try {
    const next = { ...current, account: 'mei', runId: 'run_other' };
    check(
      restorePlan(next, undefined, '没有快照时打开另一个账号的任务'),
      { ...empty, events: '/v1/runs/run_other/events?after=0' },
      `${whereIs('restore')} restore：新任务应使用自己的地址和空列表，不能共享上一个面板的行`,
    );
  } finally {
    first.rows.pop();
  }

  const other = { ...current, account: 'lin', runId: 'run_new' };
  for (const [scene, firstSnapshot, nextSnapshot] of [
    ['任务不匹配', { ...saved, runId: 'run_25' }, { ...saved, account: other.account }],
    ['账号不匹配', { ...saved, account: 'li' }, { ...saved, runId: other.runId }],
  ] as const) {
    const first = restorePlan(current, firstSnapshot, scene);
    check(first, empty, `${whereIs('restore')} restore：${scene}时应一起丢弃行和游标`);
    appendProbe(first.rows);
    try {
      check(
        restorePlan(other, nextSnapshot, `切换视图后${scene}`),
        { ...empty, events: '/v1/runs/run_new/events?after=0' },
        `${whereIs('restore')} restore：${scene}时也不能共享上一个面板刚追加的行`,
      );
    } finally {
      first.rows.pop();
    }
  }
});

test('只有同一账号、同一任务、同一次访问的响应可以写入', () => {
  const line = `${whereIs('accepts')} accepts`;
  for (const [origin, expected, reason] of [
    [{ ...current }, true, '身份逐项相同就该写入，不能比较对象引用'],
    [{ ...current, visit: 2 }, false, '离开又回来，任务相同，访问编号不同'],
    [{ ...current, runId: 'run_42' }, false, '响应属于另一个任务'],
    [{ ...current, account: 'mei' }, false, '换账号后编号从头数，会和上一个账号的编号撞上'],
  ] as const) {
    check(accepts(current, origin), expected, `${line}：${reason}`);
  }
});

test('原文请求保留知识库、文档编号和引用时的版本', () => {
  for (const [kbId, docId, version] of [
    ['travel', 'expense-policy', 2],
    ['finance', 'expense-policy', 1],
    ['travel', 'rail-terms', 12],
  ] as const) {
    check(
      documentPath({ kbId, docId, version }),
      `/v1/knowledge-bases/${kbId}/documents/${docId}/${version}`,
      `${whereIs('documentPath')} documentPath：沿用提问时的库和引用里的文档版本`,
    );
  }
});
