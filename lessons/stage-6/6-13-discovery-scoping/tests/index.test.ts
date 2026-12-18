import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));

function display(value: unknown) {
  if (value === undefined) return '未填写';
  if (value === '') return '空白';
  return typeof value === 'string' ? value : inspect(value, { breakLength: Infinity });
}

function requireValue(condition: boolean, hint: string, expected: unknown, actual: unknown) {
  if (!condition) {
    throw new Error(`${hint}\n期望：${display(expected)}\n实际：${display(actual)}`);
  }
}

function equal(actual: unknown, expected: unknown, hint: string) {
  requireValue(isDeepStrictEqual(actual, expected), hint, expected, actual);
}

function readTable(path: string, columns: string[]) {
  const name = basename(path);
  let content: string;
  try {
    content = readFileSync(path, 'utf8');
  } catch {
    throw new Error(
      `检查 ${name} 是否保存成功\n期望：可读取的 UTF-8 制表符文件\n实际：文件缺失或不可读取`,
    );
  }
  const [header, ...lines] = content
    .replace(/^\uFEFF/u, '')
    .split(/\r?\n/u)
    .filter((line) => line.trim());
  equal(
    header?.split('\t').map((cell) => cell.trim()),
    columns,
    `保留 ${name} 的表头`,
  );

  const rows = new Map<string, Record<string, string>>();
  for (const [index, line] of lines.entries()) {
    const cells = line.split('\t').map((cell) => cell.trim());
    const id = cells[0] ?? '';
    equal(cells.length, columns.length, `检查 ${name} 第 ${index + 2} 行的制表符分列`);
    requireValue(
      Boolean(id) && !rows.has(id),
      `修正 ${name} 第 ${index + 2} 行的编号`,
      '非空且未用过的编号',
      id,
    );
    rows.set(
      id,
      Object.fromEntries(columns.map((column, columnIndex) => [column, cells[columnIndex] ?? ''])),
    );
  }
  return rows;
}

function filled(value: string | undefined, hint: string) {
  requireValue(Boolean(value), hint, '填写该项', value);
}

const evidence = () =>
  readTable(fileURLToPath(new URL('../examples/evidence.tsv', import.meta.url)), [
    '编号',
    '角色',
    '访谈原话',
    '可回查材料',
  ]);
const interview = () =>
  readTable(join(target, 'interview.tsv'), [
    '证据',
    '角色',
    '原话',
    '冲突组',
    '材料编号',
    '待核对',
  ]);
const flow = () =>
  readTable(join(target, 'flow.tsv'), [
    '步骤',
    '当前角色',
    '动作和产物',
    '交给谁',
    '下一步',
    '交接条件',
    '终审方式',
    '证据',
  ]);
const assessment = () =>
  readTable(join(target, 'assessment.tsv'), [
    '场景',
    '任务',
    '拟交付',
    '价值',
    '难度',
    '样本',
    '样本状态',
    '需写审批结果',
    '安排',
    '人工责任',
    '边界和交接',
    '跟进责任',
    '复查时间',
  ]);

function cells(row: string | undefined) {
  return row?.split(/[,，]/u).map((part) => part.trim()) ?? [];
}

test('原话和说话角色能回查到四条访谈证据', () => {
  const recorded = interview();
  for (const [id, source] of evidence()) {
    equal(recorded.get(id)?.['角色'], source['角色'], `在访谈表填上 ${id} 的说话角色`);
    equal(recorded.get(id)?.['原话'], source['访谈原话'], `在访谈表逐字保留 ${id} 的原话`);
  }
});

test('把 A17 的两种口径记为同一冲突并补上核对动作', () => {
  const recorded = interview();
  const group = recorded.get('I1')?.['冲突组'];
  filled(group, '在访谈表为 I1 填写冲突组');
  equal(recorded.get('I2')?.['冲突组'], group, '在访谈表把 I2 归入 I1 的冲突组');
  const sources = { I1: ['M1', 'M3'], I2: ['M1', 'M2'], I3: ['M4'], I4: ['M6'] };
  const materials = readTable(
    fileURLToPath(new URL('../examples/case-notes.tsv', import.meta.url)),
    ['编号', '材料', '可回查字段', '课堂演练记录'],
  );
  for (const [id, required] of Object.entries(sources)) {
    const row = recorded.get(id);
    const references = cells(row?.['材料编号']);
    requireValue(
      required.every((reference) => references.includes(reference)) &&
        references.every((reference) => materials.has(reference)),
      `在访谈表为 ${id} 标出核对时需要的课堂材料`,
      `至少引用 ${required.join('、')}，其余编号也能在材料表找到`,
      references,
    );
    filled(row?.['待核对'], `在访谈表写出 ${id} 要核对的字段或事实`);
  }
});

test('现状四步都能追溯到承担角色与访谈证据', () => {
  const graph = flow();
  const source = evidence();
  for (const [step, id] of [
    ['H1', 'I1'],
    ['H2', 'I2'],
    ['H3', 'I3'],
    ['H4', 'I4'],
  ] as const) {
    const current = graph.get(step);
    equal(current?.['当前角色'], source.get(id)?.['角色'], `在流程表填上 ${step} 的负责角色`);
    equal(current?.['证据'], id, `在流程表填上 ${step} 的访谈证据编号`);
    filled(current?.['动作和产物'], `在流程表记录 ${step} 的实际动作及产物`);
  }
});

test('现状保留标准、例外、补件三条路径与人工确认', () => {
  const graph = flow();
  const edges: Record<string, Record<string, string>> = {
    H1: { H2: '已提交' },
    H2: { H1: '缺字段', H3: '活动例外', H4: '标准且口径明确' },
    H3: { H1: '缺书面批准并挂起', H4: '书面批准齐备' },
    H4: { 结束: '已通知' },
  };
  for (const [id, required] of Object.entries(edges)) {
    const current = graph.get(id);
    const next = cells(current?.['下一步']);
    equal([...next].sort(), Object.keys(required).sort(), `在流程表补全 ${id} 的出口`);
    equal(
      cells(current?.['交给谁']),
      next.map((step) => graph.get(step === '结束' ? 'H1' : step)?.['当前角色']),
      `在流程表按 ${id} 的出口顺序填写接收角色`,
    );
    equal(
      cells(current?.['交接条件']),
      next.map((step) => required[step]),
      `在流程表让 ${id} 的交接条件与下一步逐一对应`,
    );
  }
  equal(graph.get('H4')?.['终审方式'], '人工', '在流程表标出 H4 由审批负责人终审');
});

test('至少评估三个不同任务，分别登记价值、难度与样本', () => {
  const rows = assessment();
  const tasks = ['S1', 'S2', 'S3'].map((id) => rows.get(id)?.['任务']);
  requireValue(
    tasks.every(Boolean) && new Set(tasks).size === 3,
    '在评估表为 S1 至 S3 各写一个任务',
    '三个不同的任务描述',
    tasks.map(display),
  );
  const scales = ['低', '中', '高', '未知'];
  for (const [id, sample, deliverable] of [
    ['S1', 'A', '只读住宿核对草稿'],
    ['S2', 'B', '例外补件提示'],
    ['S3', 'C', '自动审批写回'],
  ] as const) {
    const row = rows.get(id);
    for (const field of ['价值', '难度']) {
      const rating = row?.[field];
      requireValue(
        rating !== undefined && scales.includes(rating),
        `在评估表填写 ${id} 的${field}`,
        scales,
        rating,
      );
    }
    equal(row?.['样本'], sample, `在评估表为 ${id} 引用对应样本`);
    equal(row?.['拟交付'], deliverable, `在评估表为 ${id} 标出对应的拟交付成果`);
  }
});

test('首轮只验证有初筛证据的只读核对场景', () => {
  const rows = assessment();
  const selected = [...rows].filter(([, row]) => row['安排'] === '首轮验证');
  equal(
    selected.map(([id]) => id),
    ['S1'],
    '在评估表把唯一的首轮名额留给 S1',
  );
  const first = rows.get('S1');
  equal(first?.['样本状态'], '可初筛', '在评估表保留 S1 的初筛样本状态');
  equal(first?.['需写审批结果'], '否', '在评估表保留 S1 的只读权限');
  equal(first?.['人工责任'], '报销专员确认答复', '在评估表为 S1 保留人工确认');
});

test('缺分母时标未知并补样本，有越权写入时触发否决', () => {
  const rows = assessment();
  for (const [id, expected, hint] of [
    [
      'S2',
      { 价值: '未知', 样本状态: '缺分母', 需写审批结果: '否', 安排: '补样本' },
      '手选两例只能辨别路径，补同期完整样本再评估',
    ],
    [
      'S3',
      { 样本状态: '仅权限证据', 需写审批结果: '是', 安排: '否决' },
      '现有权限无法写审批结果，须否决 S3 的试点',
    ],
  ] as const) {
    for (const [field, value] of Object.entries(expected)) {
      equal(rows.get(id)?.[field], value, `在评估表核对 ${id} 的「${field}」。${hint}`);
    }
  }
});

test('每个场景都填写边界和交接、跟进责任及复查时间', () => {
  const rows = assessment();
  for (const [id, responsibility] of [
    ['S1', '报销专员确认答复'],
    ['S2', '财务核对补件'],
    ['S3', '审批负责人终审'],
  ] as const) {
    equal(rows.get(id)?.['人工责任'], responsibility, `在评估表记录 ${id} 的人工责任`);
    for (const field of ['边界和交接', '跟进责任', '复查时间']) {
      filled(rows.get(id)?.[field], `在评估表补全 ${id} 的「${field}」`);
    }
  }
});
