import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { test } from 'vitest';
import type {
  DataName,
  Design,
  EndpointName,
  Estimates,
  Field,
  Home,
  Scale,
  Service,
  Source,
  UserAction,
} from '../solution/src/schema.ts';
import { BRIEF, FOLLOW_UP } from '../solution/src/brief.ts';
import {
  CONFLICTS,
  LOST_REPLIES,
  playRun,
  playSave,
  RUNS,
  type Playback,
} from '../solution/src/world.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

function fail(what: string, expected: string, actual: string): never {
  throw new Error(`${what}\n期望：${expected}\n实际：${actual}`);
}

const show = (value: unknown): string =>
  inspect(value, { breakLength: Infinity, compact: true, depth: 3 }).replace(/\s*\n\s*/g, ' ');

/** 取设计文档的一部分；没写时说清缺哪一块 */
async function read<Key extends keyof Design>(key: Key): Promise<Design[Key]> {
  const loaded = (await import(join(target, 'src', 'design.ts'))) as { design?: Partial<Design> };
  const part = loaded.design?.[key];
  if (part === undefined || part === null) {
    fail(`design.ts 导出的 design 里没有 ${key}`, `按 schema.ts 的格式写出 ${key}`, show(part));
  }
  return part;
}

const list = <Item>(value: readonly Item[] | undefined): readonly Item[] =>
  Array.isArray(value) ? (value as readonly Item[]) : [];

const DATA: DataName[] = [
  'savedGraph',
  'draftGraph',
  'history',
  'selection',
  'viewport',
  'openGraph',
  'runEvents',
  'nodeStatus',
];

test('数据流两端都在组件清单里，每份数据能从唯一的写入者送到用它的组件', async () => {
  const components = await read('components');
  const flows = await read('flows');
  const ids = components.map((component) => component.id);
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated !== undefined)
    fail('组件的名字不能重复', '每个 id 只出现一次', `有两个 ${repeated}`);

  for (const { from, to } of flows) {
    const missing = [from, to].find((id) => !ids.includes(id));
    if (missing !== undefined) {
      fail(
        `数据流 ${from} → ${to} 有一端没有组件接着`,
        '两端都写进 components',
        `清单里没有 ${missing}，现有 ${ids.join('、') || '（空）'}`,
      );
    }
  }
  const writers = new Map<DataName, string>();
  for (const name of DATA) {
    const found = components.filter((component) => list(component.writes).includes(name));
    if (found.length !== 1) {
      fail(
        `${name} 要有而且只有一个写入者`,
        '一个组件的 writes 里有它，其他组件把改动交给这个组件',
        found.length === 0 ? '没有组件写它' : `${found.map((item) => item.id).join('、')} 都在写`,
      );
    }
    writers.set(name, found[0]!.id);
  }
  const sideOf = (id: string): string => components.find((item) => item.id === id)!.side;
  for (const [name, side] of [
    ['savedGraph', 'server'],
    ['runEvents', 'server'],
    ['draftGraph', 'browser'],
  ] as const) {
    const writer = writers.get(name)!;
    if (sideOf(writer) !== side) {
      fail(
        `${name} 由 ${writer} 写入，它在 ${sideOf(writer)} 一侧`,
        side === 'server' ? '由服务端的组件写入，浏览器里只有副本' : '由浏览器里的组件写入',
        `side 是 ${sideOf(writer)}`,
      );
    }
  }
  const vague = components.find((item) => String(item.duty ?? '').trim().length < 4);
  if (vague !== undefined) {
    fail(
      `${vague.id} 的 duty 太短，看不出负责什么`,
      'duty 是一句话，说它管什么、不管什么',
      show(vague.duty),
    );
  }
  if (writers.get('draftGraph') === writers.get('nodeStatus')) {
    fail(
      `${writers.get('draftGraph')} 一个组件包办了图和运行状态`,
      '改图和算运行状态分给两个组件：事件错乱、补取的时候，不会碰到正在编辑的图',
      `draftGraph 和 nodeStatus 都由 ${writers.get('draftGraph')} 写入`,
    );
  }
  // 从写入者出发，沿着带有这份数据的流一段一段走
  const reaches = (name: DataName, goal: string): boolean => {
    const seen = new Set([writers.get(name)!]);
    for (const id of seen) {
      for (const flow of flows) {
        if (flow.from === id && list(flow.carries).includes(name)) seen.add(flow.to);
      }
    }
    return seen.has(goal);
  };
  for (const flow of flows) {
    for (const name of list(flow.carries)) {
      if (!reaches(name, flow.from)) {
        fail(
          `数据流 ${flow.from} → ${flow.to} 带着 ${name}，可是 ${flow.from} 手里没有它`,
          `先有一条流把 ${name} 从写入者 ${writers.get(name)} 送到 ${flow.from}`,
          '这份数据在这里凭空出现',
        );
      }
    }
  }
  for (const component of components) {
    for (const name of list(component.reads)) {
      if (!reaches(name, component.id)) {
        fail(
          `${component.id} 要用 ${name}，没有数据流送到`,
          `从写入者 ${writers.get(name)} 出发，有一串带着 ${name} 的数据流到 ${component.id}`,
          '中间断了',
        );
      }
    }
  }
  const mustRead: [string, DataName, (id: string) => boolean][] = [
    ['算节点状态的组件', 'runEvents', (id) => id === writers.get('nodeStatus')],
    ['存图的组件', 'draftGraph', (id) => id === writers.get('savedGraph')],
    ['执行运行的组件', 'savedGraph', (id) => id === writers.get('runEvents')],
  ];
  for (const [who, name, isIt] of mustRead) {
    const id = ids.find(isIt)!;
    if (!reaches(name, id)) {
      fail(`${who} ${id} 收不到 ${name}`, `有数据流把 ${name} 送到 ${id}`, '没有这样的流');
    }
  }
  const lonely = ids.find((id) => !flows.some((flow) => flow.from === id || flow.to === id));
  if (lonely !== undefined) {
    fail(`组件 ${lonely} 没有连着任何数据流`, '补上它的数据流，或者去掉它', '孤零零的一个框');
  }
});

/** 只判没有争议的几份；撤销历史、视口、选区按产品取舍，几种放法都行 */
const HOMES: Record<DataName, { allowed: Home[]; need: string }> = {
  savedGraph: { allowed: ['server'], need: '换一台电脑也能打开' },
  draftGraph: { allowed: ['device'], need: '断网时改的内容，刷新之后还在' },
  history: { allowed: ['memory', 'device'], need: '撤销只跟这次编辑有关，同事看不到' },
  selection: { allowed: ['memory', 'address'], need: '同事正常打开图时，看不到你选中了什么' },
  viewport: { allowed: ['memory', 'device', 'address'], need: '每个人看的位置各不相同' },
  openGraph: { allowed: ['address'], need: '把链接发给同事，打开的是同一张图、同一次运行' },
  runEvents: { allowed: ['server'], need: '页面关着的时候运行还在继续，回来能看到全部经过' },
  nodeStatus: { allowed: ['events', 'server'], need: '和运行事件永远对得上，不会各说各的' },
};

test('刷新、断网、发链接之后，八份数据都能从对的地方找回来', async () => {
  const homes = await read('homes');
  for (const name of DATA) {
    const { allowed, need } = HOMES[name];
    if (!allowed.includes(homes[name])) {
      fail(`${name} 放在这里，做不到它该做到的事`, need, show(homes[name]));
    }
  }
});

/**
 * 题面和追问之外再换两组规模。三倍以内都算对，所以各组结果要隔得够远：
 * 小图连线多、改得勤，一组又以节点为主、断线很久。写死的数字、漏掉的一项都会露出来
 */
const SCALES: [title: string, scale: Scale][] = [
  ['题面的规模', BRIEF],
  ['追问的规模', FOLLOW_UP],
  [
    '一组没公开的规模：图小，连线比节点多得多',
    {
      nodes: 40,
      edges: 900,
      nodeBytes: 300,
      edgeBytes: 90,
      undoSteps: 30,
      nodesPerStep: 1,
      refBytes: 8,
      editors: 15,
      autosaveSeconds: 5,
      eventsPerSecond: 4,
      offlineSeconds: 20,
    },
  ],
  [
    '一组没公开的规模：节点又多又大，断线一整晚',
    {
      nodes: 60_000,
      edges: 2000,
      nodeBytes: 2000,
      edgeBytes: 100,
      undoSteps: 400,
      nodesPerStep: 2,
      refBytes: 8,
      editors: 3000,
      autosaveSeconds: 6,
      eventsPerSecond: 200,
      offlineSeconds: 28_800,
    },
  ],
];
const EXPECTED: Record<keyof Estimates, (scale: Scale) => number> = {
  archiveBytes: (s) => s.nodes * s.nodeBytes + s.edges * s.edgeBytes,
  fullSaveBytesPerSecond: (s) =>
    (s.editors * (s.nodes * s.nodeBytes + s.edges * s.edgeBytes)) / s.autosaveSeconds,
  sharedHistoryBytes: (s) =>
    s.undoSteps * ((s.nodes + s.edges) * s.refBytes + s.nodesPerStep * s.nodeBytes),
  replayEvents: (s) => s.eventsPerSecond * s.offlineSeconds,
};
const LABELS: Record<keyof Estimates, { title: string; from: string }> = {
  archiveBytes: { title: '一张图存成 JSON 的大小', from: '节点和连线都要算，各有多少、各多大' },
  fullSaveBytesPerSecond: {
    title: '每次都存整张图时，服务端每秒收到的字节数',
    from: '一张图多大、多少人在存、隔多久存一次',
  },
  sharedHistoryBytes: {
    title: '没改的对象共用时，撤销历史占的内存',
    from: '每一步存一组引用，再加上真正改过的节点',
  },
  replayEvents: { title: '断线后要补的事件数', from: '每秒来多少、断了多久' },
};

test('四个估算是从规模算出来的，换几组规模，结果仍在正确值的三倍以内', async () => {
  const estimates = await read('estimates');
  for (const [title, scale] of SCALES) {
    for (const key of Object.keys(EXPECTED) as (keyof Estimates)[]) {
      const right = EXPECTED[key](scale);
      const actual: unknown =
        typeof estimates[key] === 'function' ? estimates[key](scale) : estimates[key];
      if (typeof actual !== 'number' || !(actual >= right / 3 && actual <= right * 3)) {
        const off =
          typeof actual === 'number' && actual > 0
            ? `，${actual > right ? '大' : '小'}了 ${Math.round(Math.max(actual / right, right / actual)).toLocaleString('en-US')} 倍`
            : '';
        fail(
          `按${title}，${LABELS[key].title}（${key}）不在同一个数量级`,
          `和正确值差三倍以内。要用到：${LABELS[key].from}`,
          `${typeof actual === 'number' ? Math.round(actual).toLocaleString('en-US') : show(actual)}${off}`,
        );
      }
    }
  }
});

test('接口发送的每个字段都有来处，保存带编辑起点的版本，发起运行带图的版本和不变的键', async () => {
  const endpoints = await read('endpoints');
  const need: Record<EndpointName, { sends: Field[]; returns: Field[] }> = {
    'load-graph': { sends: ['graphId'], returns: ['graph', 'version'] },
    'save-graph': { sends: ['graphId', 'graph', 'baseVersion'], returns: ['version'] },
    'start-run': { sends: ['graphId', 'version', 'idempotencyKey'], returns: ['runId'] },
    'load-run': { sends: ['runId'], returns: ['nodeStates', 'lastSeq'] },
    'run-events': { sends: ['runId', 'afterSeq'], returns: ['seq', 'nodeId', 'nodeState'] },
  };
  for (const name of Object.keys(need) as EndpointName[]) {
    const endpoint = endpoints[name];
    if (endpoint === undefined) fail(`缺少接口 ${name}`, '写出方法、路径和字段', '没有');
    for (const field of need[name].sends) {
      if (endpoint.sends?.[field] === undefined) {
        const reasons: Partial<Record<Field, string>> = {
          baseVersion: '服务端看不出你是从哪一版改起的，只能让后存的盖掉先存的',
          version: '发起之后同事又存了一版，跑的是哪一版就说不清',
          idempotencyKey: '响应丢了再点一次，会跑两遍',
          afterSeq: '断线后只能从头再要，或者漏掉一段',
        };
        fail(
          `${name} 没有发送 ${field}${reasons[field] === undefined ? '' : `：${reasons[field]}`}`,
          `sends 里写上 ${field} 和它的来处`,
          show(endpoint.sends),
        );
      }
    }
    for (const field of need[name].returns) {
      if (!list(endpoint.returns).includes(field)) {
        fail(`${name} 没有返回 ${field}`, `returns 里有 ${field}`, show(endpoint.returns));
      }
    }
    const sources = Object.entries(endpoint.sends).flatMap(([field, source]) =>
      [source].flat().map((one): [string, Source] => [field, one]),
    );
    for (const [field, source] of sources) {
      if (source === 'address' || source === 'draft' || source === 'new-key') continue;
      const [from, returned] = String(source).split('.') as [EndpointName, Field];
      if (!list(endpoints[from]?.returns).includes(returned)) {
        fail(
          `${name} 的 ${field} 写着来自 ${source}，可是那里拿不到`,
          `${from} 的 returns 里有 ${returned}，或者换一个来处`,
          `${from} 返回 ${show(endpoints[from]?.returns)}`,
        );
      }
    }
  }
  const versionLike: [EndpointName, Field][] = [
    ['save-graph', 'baseVersion'],
    ['start-run', 'version'],
  ];
  for (const [name, field] of versionLike) {
    const sources = [endpoints[name].sends[field]!].flat();
    const wrong = sources.find(
      (source) => source !== 'load-graph.version' && source !== 'save-graph.version',
    );
    if (wrong !== undefined) {
      fail(`${name} 的 ${field} 要用服务端给过的版本号`, '来自读图或保存的返回', show(wrong));
    }
    for (const [source, when] of [
      ['load-graph.version', '刚打开、还没有保存过的时候，没有别的版本号可用'],
      ['save-graph.version', '自动保存过一次之后，打开时的版本已经过时'],
    ] as const) {
      if (!sources.includes(source)) {
        fail(
          `${name} 的 ${field} 少了一个来处：${when}`,
          '写成数组，两种时候各用哪个接口返回的版本',
          show(endpoints[name].sends[field]),
        );
      }
    }
  }
  if (show([endpoints['start-run'].sends.idempotencyKey].flat()) !== show(['new-key'])) {
    fail(
      'start-run 的 idempotencyKey 在发起时生成，重试时沿用',
      'new-key',
      show(endpoints['start-run'].sends.idempotencyKey),
    );
  }
  const after = [endpoints['run-events'].sends.afterSeq!].flat();
  const strange = after.find((one) => one !== 'run-events.seq' && one !== 'load-run.lastSeq');
  if (!after.includes('run-events.seq') || strange !== undefined) {
    fail(
      'run-events 的 afterSeq 是画布已经算进去的最后一条',
      '断线重连时来自收到并算过的事件；刚打开时可以来自快照',
      show(endpoints['run-events'].sends.afterSeq),
    );
  }
  const errors = Object.keys(endpoints['save-graph'].errors ?? {});
  if (!errors.includes('409') && !errors.includes('412')) {
    fail(
      'save-graph 没有写版本冲突时返回什么、前端接着做什么',
      'errors 里有 409 或 412',
      errors.length === 0 ? '没有写任何错误' : `只有 ${errors.join('、')}`,
    );
  }
  for (const [name, { errors: plans }] of Object.entries(endpoints)) {
    const silent = Object.entries(plans ?? {}).find(([, then]) => String(then).trim() === '');
    if (silent !== undefined) {
      fail(`${name} 返回 ${silent[0]} 之后，没有写前端接着做什么`, '一句话', show(silent[1]));
    }
  }
});

function report(what: string, title: string, { log, problems }: Playback): void {
  if (problems.length === 0) return;
  fail(
    `${what}，情形「${title}」没有收拾干净`,
    '两个人的改动都在，同一个节点改得不一样时由人决定过，最后存进了服务端',
    `${problems.join('；')}。经过：${log.join(' → ') || '一步都没有做'}`,
  );
}

test('同事先存过一版时，恢复步骤不盖掉他的改动，也不丢自己的改动', async () => {
  const { conflict } = await read('recovery');
  for (const situation of CONFLICTS) {
    report('保存时发现同事存过新版本', situation.title, playSave(list(conflict), situation));
  }
});

test('保存没收到响应时，先查明服务端是哪一版，再决定要不要重存', async () => {
  const { lostReply } = await read('recovery');
  for (const situation of LOST_REPLIES) {
    report('保存发出去了，没有收到响应', situation.title, playSave(list(lostReply), situation));
  }
});

test('运行事件缺了一条就停下补取，重复和迟到的不改结论，补不上时写明不知道', async () => {
  const policy = await read('runView');
  for (const situation of RUNS) {
    const { log, problems } = playRun(policy, situation);
    if (problems.length > 0) {
      fail(
        `情形「${situation.title}」，画布和服务端的记录对不上`,
        '节点状态、执行次数和服务端一致，拿不准的写「状态未知」',
        `${problems.join('；')}。经过：${log.join(' → ') || '没有特别的处理'}`,
      );
    }
  }
});

test('任何一个服务不可用时画布都能编辑和撤销，只停用离不开它的操作', async () => {
  const whenDown = await read('whenDown');
  const rules: Record<Service, { stop: UserAction; keep: UserAction[] }> = {
    'graph-service': { stop: 'save', keep: ['edit', 'undo', 'watch-run'] },
    'run-service': { stop: 'start-run', keep: ['edit', 'undo', 'save'] },
    'event-stream': { stop: 'watch-run', keep: ['edit', 'undo', 'save'] },
  };
  for (const service of Object.keys(rules) as Service[]) {
    const plan = whenDown[service];
    const stops = list(plan?.stops);
    const { stop, keep } = rules[service];
    const wrong = keep.find((action) => stops.includes(action));
    if (wrong !== undefined) {
      fail(`${service} 不可用时，${wrong} 不该跟着停`, `${keep.join('、')} 照常能用`, show(stops));
    }
    if (!stops.includes(stop)) {
      fail(`${service} 不可用时，${stop} 做不成，要停用并说明`, `stops 里有 ${stop}`, show(stops));
    }
    if (typeof plan.tells !== 'string' || plan.tells.trim().length < 4) {
      fail(`${service} 不可用时，没有写告诉用户什么`, 'tells 是一句话', show(plan.tells));
    }
  }
});
