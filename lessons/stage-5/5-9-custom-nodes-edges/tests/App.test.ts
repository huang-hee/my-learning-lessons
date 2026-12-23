import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { afterAll, beforeAll, test } from 'vitest';
import { FlowPage, Lesson, PageBuildError } from '../../5-8-react-flow-basics/dev/flow-page.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');

let lesson: Lesson;
let broken: PageBuildError | undefined;
beforeAll(async () => {
  try {
    lesson = await Lesson.open(target);
  } catch (error) {
    // 代码打包不了：每条要求都用这份说明报告
    if (!(error instanceof PageBuildError)) throw error;
    broken = error;
  }
}, 90_000);
afterAll(() => lesson?.close());

/** 每条要求打开一个新页面，互不影响，所以几条可以同时判 */
function requirement(name: string, run: (flow: FlowPage) => Promise<void>) {
  test.concurrent(name, { timeout: 60_000 }, async () => {
    if (broken) throw broken;
    const flow = await lesson.page({ width: 1440, height: 1000 });
    try {
      await run(flow);
    } finally {
      await flow.close();
    }
  });
}

type Point = { x: number; y: number };
type Ends = { source: string; sourceHandle: string; target: string; targetHandle: string };
type File = { version: number; nodes: Record<string, unknown>[]; edges: (Ends & { id: string })[] };

const list = (items: readonly string[]) => items.join('、') || '没有';
const quote = (value: unknown) => JSON.stringify(value) ?? '没有';

/** 写成「节点.端口 → 节点.端口」的一条连线 */
function link(id: string, ends: string): Ends & { id: string } {
  const [from, to] = ends.split(' → ') as [string, string];
  const [source, sourceHandle] = from.split('.') as [string, string];
  const [goal, targetHandle] = to.split('.') as [string, string];
  return { id, source, sourceHandle, target: goal, targetHandle };
}

const steps: Record<string, { params: Record<string, unknown> }> = {
  policy: { params: { documentId: 'expense-policy' } },
  region: { params: { region: '全国' } },
  amount: { params: { limit: 650 } },
  branch: {
    params: {
      field: 'result',
      cases: [
        { id: 'c1', label: '超出上限' },
        { id: 'c2', label: '未超上限' },
      ],
    },
  },
  draft: { params: { title: '差旅核对结果' } },
};
const step = (id: string, kind: string, x: number, y: number) => ({
  id,
  kind,
  position: { x, y },
  params: steps[kind]!.params,
});

const STATUS = '[role="status"]';
const LIST = 'ul[aria-label="当前连线"]';
const JSON_BOX = '.connection-panel textarea';
const FIRST = '读取制度 · 适用条款 → 核对地区 · 制度条款';

const status = (flow: FlowPage) =>
  flow.page.run((query: string) => document.querySelector(query)?.textContent ?? '', STATUS);

/** 连线清单里的文字 */
const links = (flow: FlowPage) =>
  flow.page.run(
    (query: string) =>
      [...document.querySelectorAll(`${query} li`)].map(
        (item) => item.querySelector('span')?.textContent ?? '',
      ),
    LIST,
  );

async function expectLinks(flow: FlowPage, action: string, expected: string[], hint: string) {
  await flow.expect(action, async () => (await links(flow)).toSorted(), expected.toSorted(), {
    said: (value) => `连线清单是：${list(value)}`,
    hint,
  });
  await flow.expect(action, () => flow.drawnEdges(), expected.length, {
    said: (value) => `画布上画着 ${value} 条连线`,
    hint,
  });
}

async function importFile(flow: FlowPage, file: unknown) {
  await flow.center(JSON_BOX, '「流程 JSON」文本框');
  await flow.page.run((query: string) => {
    const box = document.querySelector<HTMLTextAreaElement>(query)!;
    box.focus();
    box.select();
  }, JSON_BOX);
  await flow.page.type(typeof file === 'string' ? file : JSON.stringify(file));
  await flow.clickButton('从文本框导入');
}

/** 导入判题自己准备的一张图，导入不了就报告 */
async function open(flow: FlowPage, nodes: unknown[], edges: unknown[], hint = '') {
  await importFile(flow, { version: 2, nodes, edges });
  await flow.expect(
    `导入一张 ${nodes.length} 个节点、${edges.length} 条连线的图。`,
    async () => [(await flow.nodes()).length, (await links(flow)).length],
    [nodes.length, edges.length],
    {
      said: ([shown, connected]) => `画布上有 ${shown} 个节点、${connected} 条连线`,
      hint: hint || lesson.where('readDocument'),
    },
  );
  await flow.page.click(await flow.center('.react-flow__controls-fitview', '「适应画布」按钮'));
}

async function exportText(flow: FlowPage): Promise<string> {
  await flow.clickButton('导出到文本框');
  return flow.page.run(
    (query: string) => document.querySelector<HTMLTextAreaElement>(query)!.value,
    JSON_BOX,
  );
}

async function exportFile(flow: FlowPage): Promise<File> {
  const text = await exportText(flow);
  try {
    return JSON.parse(text) as File;
  } catch {
    flow.fail(
      '点「导出到文本框」。',
      '文本框里是一份 JSON',
      text === '' ? '文本框是空的' : `文本框里是 ${text.slice(0, 60)}`,
      lesson.where('toDocument'),
    );
  }
}

const inputs = (flow: FlowPage, id: string) =>
  flow.page.run(
    (node: string) =>
      [
        ...document.querySelectorAll<HTMLInputElement>(
          `.react-flow__node[data-id="${node}"] input`,
        ),
      ].map((input) => input.value),
    id,
  );
const inputOf = (flow: FlowPage, id: string) =>
  flow.center(`.react-flow__node[data-id="${id}"] input`, `节点 ${id} 里的输入框`);

async function retype(flow: FlowPage, id: string, text: string) {
  await flow.page.click(await inputOf(flow, id));
  await flow.page.run((node: string) => {
    document
      .querySelector<HTMLInputElement>(`.react-flow__node[data-id="${node}"] input`)!
      .select();
  }, id);
  await flow.page.type(text);
}

// ---- 端口和卡片 ----

type Handle = { id: string; side: string; name: string };

const handles = (flow: FlowPage, id: string): Promise<Handle[]> =>
  flow.page.run((node: string) => {
    const card = document.querySelector(`.react-flow__node[data-id="${node}"]`)!;
    const box = card.getBoundingClientRect();
    return [...card.querySelectorAll('.react-flow__handle')].map((handle) => {
      const { x, width } = handle.getBoundingClientRect();
      return {
        id: handle.getAttribute('data-handleid') ?? '没有编号',
        side: `${handle.classList.contains('source') ? '输出' : '输入'}端口在${
          x + width / 2 > box.x + box.width / 2 ? '右' : '左'
        }边`,
        name: handle.getAttribute('aria-label') ?? '',
      };
    });
  }, id);

requirement('每个节点按登记表画出输入和输出端口，端口有名称和数据类型', async (flow) => {
  const hint = lesson.where('PortRow', 'StepCard');
  const expected: Record<string, [string, string, string, string][]> = {
    policy: [['citation', '输出端口在右边', '适用条款', '条款引用']],
    region: [
      ['citation', '输入端口在左边', '制度条款', '条款引用'],
      ['previous', '输入端口在左边', '上游结论', '核对结论'],
      ['citation', '输出端口在右边', '适用条款', '条款引用'],
      ['decision', '输出端口在右边', '结论', '核对结论'],
    ],
    branch: [
      ['value', '输入端口在左边', '判断依据', '核对结论'],
      ['case:c1', '输出端口在右边', '超出上限', '核对结论'],
      ['case:c2', '输出端口在右边', '未超上限', '核对结论'],
    ],
  };
  for (const [node, ports] of Object.entries(expected)) {
    const actual = await handles(flow, node);
    const action = `打开页面，看节点 ${node} 的端口。`;
    await flow.expect(
      action,
      () => Promise.resolve(actual.map(({ id, side }) => `${id}（${side}）`).toSorted()),
      ports.map(([id, side]) => `${id}（${side}）`).toSorted(),
      { said: list, hint },
    );
    for (const [id, side, label, type] of ports) {
      const { name } = actual.find((port) => port.id === id && port.side === side)!;
      if (!name.includes(label) || !name.includes(type))
        flow.fail(
          action,
          `端口 ${id} 的可访问名称里有「${label}」和「${type}」`,
          name ? `名称是「${name}」` : '没有 aria-label',
          hint,
        );
    }
  }
  const names = await flow.page.run(() =>
    [...document.querySelectorAll('.react-flow__node')].map(
      (node) => node.getAttribute('aria-label') ?? '',
    ),
  );
  await flow.expect(
    '打开页面，读五个节点的名称（aria-label）。',
    () => Promise.resolve(names),
    ['读取制度', '核对地区', '核对金额', '条件分支', '起草通知'],
    {
      said: (value) => list(value.map((name) => name || '没有名称')),
      hint: lesson.where('createStep'),
    },
  );
});

requirement('在节点里填参数不会带走节点，也不会让其他节点重新渲染', async (flow) => {
  const typing = '点进「核对地区」的输入框，输入 3 个字，数每个节点重新渲染的次数。';
  // 点一下会选中节点，nodeTypes 每次渲染都新建的话，这时卡片就已经重建了
  await flow.startCounting();
  await flow.page.click(await inputOf(flow, 'region'));
  for (const letter of ['甲', '乙', '丙']) await flow.page.type(letter);
  const report = await flow.stopCounting();
  // 先看有没有重建：输入框被重建时焦点会丢，字也就没输进去
  if (Object.keys(report.mounts).length > 0)
    flow.fail(
      typing,
      '没有节点被卸载重建',
      `${Object.keys(report.mounts).join('、')} 被卸载重建了，输入框会失去焦点`,
      '去看：Canvas.tsx 里传给 ReactFlow 的 nodeTypes，是不是写在组件里、每次渲染都新建',
    );
  const [value = ''] = await inputs(flow, 'region');
  if (!['甲', '乙', '丙'].every((letter) => value.includes(letter)))
    flow.fail(typing, '输入框里有这 3 个字', `输入框里是「${value}」`, lesson.where('setParams'));
  const others = Object.entries(report.nodes).filter(([id]) => id !== 'region');
  if (others.length > 0)
    flow.fail(
      typing,
      '只有 region 重新渲染',
      others.map(([id, times]) => `${id} 渲染了 ${times} 次`).join('，'),
      lesson.where('setParams', 'changeNodes'),
    );

  const hint = lesson.where('StepCard');
  const before = await flow.node('region');
  await flow.dragBy(await inputOf(flow, 'region'), 60, 40);
  const after = await flow.node('region');
  if (after.x !== before.x || after.y !== before.y)
    flow.fail(
      '在「核对地区」的输入框里按住鼠标，往右拖 60、往下拖 40。',
      '节点不动，只选中输入框里的文字',
      `节点跟着移动了 (${Math.round(after.x - before.x)}, ${Math.round(after.y - before.y)})`,
      hint,
    );
  await retype(flow, 'region', '北京 上海');
  await flow.expect('把输入框改成「北京 上海」。', () => inputs(flow, 'region'), ['北京 上海'], {
    said: (value) => `输入框里是「${value.join('、')}」`,
    hint: lesson.where('setParams'),
  });
  await flow.dragBy(
    await flow.center('.react-flow__node[data-id="region"] h3', '节点 region 的标题'),
    60,
    40,
  );
  const moved = await flow.node('region');
  if (Math.abs(moved.x - before.x) < 20)
    flow.fail('按住「核对地区」的标题往右拖 60。', '节点跟着移动', '节点没有动', hint);

  await retype(flow, 'amount', '');
  await flow.page.type('8');
  await flow.expect('清空「核对金额」的数字框，再输入 8。', () => inputs(flow, 'amount'), ['8'], {
    said: (value) => `数字框里是「${value.join('、')}」`,
    hint: lesson.where('NumberInput', 'ParamsForm'),
  });
  await flow.page.click(
    await flow.center('.react-flow__node[data-id="branch"] h3', '条件分支的标题'),
  );
  await flow.page.run(() =>
    document
      .querySelector<HTMLElement>('.react-flow__node[data-id="branch"] button:not([disabled])')!
      .focus(),
  );
  await flow.page.press('Backspace');
  await flow.expect(
    '选中条件分支，把焦点移到它里面的按钮上，按退格键。',
    async () => (await flow.nodes()).length,
    5,
    {
      said: (value) => (value === 5 ? '五个节点都在' : `只剩 ${value} 个节点，条件分支被删掉了`),
      hint: `${hint}。画布的快捷键要避开节点里的控件`,
    },
  );
});

/** 接在某个输出端口上的连线，起点和端口中心在竖直方向差多少像素 */
const gap = (flow: FlowPage, node: string, port: string, index: number) =>
  flow.page.run(
    (id: string, handle: string, at: number) => {
      const box = document
        .querySelector(`.react-flow__handle.source[data-nodeid="${id}"][data-handleid="${handle}"]`)
        ?.getBoundingClientRect();
      const path = document.querySelectorAll<SVGPathElement>('path.react-flow__edge-path')[at];
      if (!box || !path) return null;
      const start = path.getPointAtLength(0).matrixTransform(path.getScreenCTM()!);
      return Math.round(Math.abs(start.y - (box.y + box.height / 2)));
    },
    node,
    port,
    index,
  );

requirement('增减、调换分支以后，连线跟着端口走，去掉的分支只带走它自己的线', async (flow) => {
  const hint = lesson.where('StepCard');
  await flow.connect('branch', 'draft', { from: 'case:c2', to: 'decision' });
  await expectLinks(
    flow,
    '从条件分支的「未超上限」拖线到起草通知的「核对结论」。',
    [FIRST, '条件分支 · 未超上限 → 起草通知 · 核对结论'],
    lesson.where('PortRow'),
  );
  await flow.clickButton('上移「未超上限」');
  const names = await flow.page.run(() =>
    [...document.querySelectorAll<HTMLInputElement>('.card-cases input')].map(({ value }) => value),
  );
  if (!isDeepStrictEqual(names, ['未超上限', '超出上限']))
    flow.fail(
      '点「上移「未超上限」」。',
      '分支的次序是 未超上限、超出上限',
      `次序是 ${list(names)}`,
      lesson.where('setParams'),
    );
  const distance = await gap(flow, 'branch', 'case:c2', 1);
  if (distance === null || distance > 3)
    flow.fail(
      '点「上移「未超上限」」，端口换到了上一行。',
      '连线的起点跟到端口现在的位置',
      distance === null
        ? '连线不见了'
        : `连线的起点离端口还有 ${distance} 像素，停在换位之前的地方`,
      hint,
    );
  await flow.clickButton('添加分支');
  await flow.connect('branch', 'draft', { from: 'case:c3', to: 'decision' });
  await expectLinks(
    flow,
    '点「添加分支」，再从新端口拖线到起草通知的「核对结论」。',
    [FIRST, '条件分支 · 未超上限 → 起草通知 · 核对结论', '条件分支 · 分支 3 → 起草通知 · 核对结论'],
    hint,
  );

  await open(
    flow,
    [step('branch', 'branch', 0, 0), step('draft', 'draft', 320, 40)],
    [
      link('over', 'branch.case:c1 → draft.decision'),
      link('under', 'branch.case:c2 → draft.decision'),
    ],
  );
  await flow.clickButton('去掉「超出上限」');
  await expectLinks(
    flow,
    '两个分支各接着一条线，去掉「超出上限」。',
    ['条件分支 · 未超上限 → 起草通知 · 核对结论'],
    lesson.where('changeNodes', 'dropDangling', 'setParams'),
  );
});

// ---- 连线规则 ----

/** 拖线经过一个输入端口时，它被标成什么样 */
const mark = (flow: FlowPage, node: string, port: string) =>
  flow.page.run(
    (id: string, handle: string) => {
      const { classList } = document.querySelector(
        `.react-flow__handle.target[data-nodeid="${id}"][data-handleid="${handle}"]`,
      )!;
      return classList.contains('valid') ? '标成可以接' : '标成不能接';
    },
    node,
    port,
  );

/** 在「连接端口」面板里选两个端口，再点「添加连线」。名称只写开头就行 */
async function connectByPanel(flow: FlowPage, output: string, input: string) {
  for (const [label, choice] of [
    ['输出端口', output],
    ['输入端口', input],
  ] as const) {
    const found = await flow.page.run(
      (name: string, text: string) => {
        const select = [...document.querySelectorAll('select')].find(
          (item) => item.labels?.[0]?.firstChild?.textContent?.trim() === name,
        );
        const option = [...(select?.options ?? [])].find((item) => item.text.startsWith(text));
        if (!select || !option) return false;
        // 和真的选中一样：改 DOM 的值，再触发 change
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(
          select,
          option.value,
        );
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      },
      label,
      choice,
    );
    if (!found)
      flow.fail(
        '看「连接端口」面板。',
        `「${label}」里可以选 ${choice}`,
        '没有这一项',
        lesson.where('portsOf'),
      );
    await flow.page.settle();
  }
  await flow.clickButton('添加连线');
}

const ruleHint = () => lesson.where('validateConnection');

/** 拖线并等到清单稳定 */
async function drag(flow: FlowPage, ends: string) {
  const { source, sourceHandle, target: goal, targetHandle } = link('', ends);
  await flow.connect(source, goal, { from: sourceHandle, to: targetHandle });
}

async function expectRejected(
  flow: FlowPage,
  action: string,
  before: string[],
  reason: string,
  hint = ruleHint(),
  messageHint = lesson.where('explain', 'Canvas'),
) {
  await expectLinks(flow, action, before, hint);
  await flow.expect(action, async () => (await status(flow)).includes(reason), true, {
    said: (value) => (value ? `状态文字里有「${reason}」` : '状态文字里没有这句'),
    hint: messageHint,
  });
}

requirement('类型对得上的端口才能接，松手之前就标出能不能接', async (flow) => {
  const canvasHint = lesson.where('Canvas');
  await flow.connect('policy', 'amount', { from: 'citation', to: 'previous', hold: true });
  await flow.expect(
    '从「适用条款」拖线，停在核对金额的「上游结论」上，还没有松手。',
    () => mark(flow, 'amount', 'previous'),
    '标成不能接',
    { said: (value) => `端口${value}`, hint: canvasHint },
  );
  const next = await flow.handle('amount', 'target', 'citation');
  await flow.page.move(next);
  await flow.page.settle();
  await flow.expect(
    '不松手，移到同一个节点的「制度条款」上。',
    () => mark(flow, 'amount', 'citation'),
    '标成可以接',
    { said: (value) => `端口${value}`, hint: canvasHint },
  );
  await flow.page.up(next);
  await expectLinks(
    flow,
    '在「制度条款」上松手。',
    [FIRST, '读取制度 · 适用条款 → 核对金额 · 制度条款'],
    canvasHint,
  );
  await drag(flow, 'region.decision → amount.previous');
  await drag(flow, 'region.decision → draft.decision');
  await drag(flow, 'region.citation → draft.material');
  const hint = lesson.where('validateConnection');
  const accepted = [
    FIRST,
    '读取制度 · 适用条款 → 核对金额 · 制度条款',
    '核对地区 · 结论 → 核对金额 · 上游结论',
    '核对地区 · 结论 → 起草通知 · 核对结论',
    '核对地区 · 适用条款 → 起草通知 · 附加材料',
  ];
  await expectLinks(
    flow,
    '再从核对地区接三条线：结论接到「上游结论」和「核对结论」，条款接到文字类型的「附加材料」。',
    accepted,
    hint,
  );
  await drag(flow, 'region.citation → branch.value');
  await expectRejected(
    flow,
    '把核对地区的「适用条款」拖到条件分支的「判断依据」。',
    accepted,
    '数据类型不一致',
    hint,
  );
});

requirement(
  '重复、超过条数、连到自己和成环的连线都接不上，拖线、面板和代码加线都一样',
  async (flow) => {
    await drag(flow, 'region.decision → amount.previous');
    const two = [FIRST, '核对地区 · 结论 → 核对金额 · 上游结论'];
    await drag(flow, 'region.decision → amount.previous');
    await expectRejected(flow, '把同一对端口再连一次。', two, '已经连接');
    await drag(flow, 'policy.citation → region.citation');
    await expectRejected(flow, '把「适用条款」再连到「制度条款」一次。', two, '已经连接');

    await open(
      flow,
      [
        step('first', 'policy', 0, 0),
        step('second', 'policy', 0, 180),
        step('one', 'region', 300, 0),
        step('two', 'region', 300, 260),
        step('draft', 'draft', 620, 100),
      ],
      [link('a', 'first.citation → one.citation'), link('b', 'one.decision → draft.decision')],
    );
    await drag(flow, 'second.citation → one.citation');
    const kept = [
      '读取制度 · 适用条款 → 核对地区 · 制度条款',
      '核对地区 · 结论 → 起草通知 · 核对结论',
    ];
    await expectRejected(
      flow,
      '「制度条款」已经接着一条线，再从另一个读取制度接过来。',
      kept,
      '只能接一条',
    );
    await drag(flow, 'two.decision → draft.decision');
    await expectLinks(
      flow,
      '「核对结论」可以接多条线，从第二个核对地区再接一条。',
      [...kept, '核对地区 · 结论 → 起草通知 · 核对结论'],
      ruleHint(),
    );

    // 面板不经过拖线，拖线途中的检查管不到它
    const panelHint = lesson.where('changeEdges', 'connect');
    await flow.restart();
    for (const [output, input, reason] of [
      ['读取制度 · 适用条款', '核对地区 · 制度条款', '已经连接'],
      ['核对地区 · 结论', '核对地区 · 上游结论', '自身'],
      ['读取制度 · 适用条款', '核对金额 · 上游结论', '数据类型不一致'],
    ] as const) {
      await connectByPanel(flow, output, input);
      await expectRejected(
        flow,
        `不拖线，在「连接端口」面板里选 ${output} 和 ${input}，点「添加连线」。`,
        [FIRST],
        reason,
        panelHint,
        panelHint,
      );
    }

    // 页面里别的代码也能改画布的连线，例如粘贴、自动布局
    const codeHint = lesson.where('changeEdges', 'onEdgesChange');
    for (const [what, ends] of [
      ['连到自己的线', 'region.decision → region.previous'],
      ['第二条接到「制度条款」的线', 'policy.citation → region.citation'],
      ['起点端口不存在的线', 'policy.nothing → draft.material'],
    ] as const) {
      await flow.addEdgeByCode({ ...link('by-code', ends), type: 'removable' });
      await expectLinks(
        flow,
        `不经过 onConnect，在代码里用 useReactFlow() 的 addEdges 加一条${what}。`,
        [FIRST],
        codeHint,
      );
    }
    await flow.updateEdgeByCode('link-1', { target: 'amount', targetHandle: 'previous' });
    await expectLinks(
      flow,
      '在代码里用 useReactFlow() 的 updateEdge 把第一条线的终点改到类型不同的「上游结论」。',
      [FIRST],
      codeHint,
    );

    await drag(flow, 'region.decision → region.previous');
    await expectRejected(flow, '把核对地区的「结论」连到它自己的「上游结论」。', [FIRST], '自身');
    await drag(flow, 'region.decision → amount.previous');
    await drag(flow, 'amount.decision → branch.value');
    const chain = [
      FIRST,
      '核对地区 · 结论 → 核对金额 · 上游结论',
      '核对金额 · 结论 → 条件分支 · 判断依据',
    ];
    await drag(flow, 'branch.case:c1 → region.previous');
    await expectRejected(
      flow,
      '已有 核对地区 → 核对金额 → 条件分支，再把条件分支连回核对地区。',
      chain,
      '回到源节点',
      lesson.where('canReach', 'validateConnection'),
    );
    await drag(flow, 'amount.decision → draft.decision');
    await drag(flow, 'region.decision → draft.decision');
    await expectLinks(
      flow,
      '从核对金额、核对地区各连一条线到起草通知。两条路汇合，没有绕回来。',
      [...chain, '核对地区 · 结论 → 起草通知 · 核对结论', '核对金额 · 结论 → 起草通知 · 核对结论'],
      lesson.where('canReach', 'validateConnection'),
    );
  },
);

/** 每层两个节点，都接到下一层的两个节点：每多一层，从头到尾的路就多一倍 */
function layered(layers: number) {
  const nodes = Array.from({ length: layers }, (_, layer) =>
    ['a', 'b'].map((side, row) => step(`${side}${layer}`, 'region', layer * 260, row * 220)),
  ).flat();
  // 从最后一层往前接，每接一条都要走完它后面的全部节点
  const edges = Array.from({ length: layers - 1 }, (_, layer) =>
    ['a', 'b'].flatMap((from) =>
      ['a', 'b'].map((to) =>
        link(`${from}${to}${layer}`, `${from}${layer}.decision → ${to}${layer + 1}.previous`),
      ),
    ),
  )
    .toReversed()
    .flat();
  return { version: 2, nodes, edges };
}

requirement('很多条路汇合的图，查环的步数不会成倍增加', async (flow) => {
  const hint = lesson.where('canReach', 'validateConnection');
  /** 导入一张图，返回读者代码里每一行执行了多少次 */
  const runs = async (layers: number) => {
    const file = layered(layers);
    const counts = new Map<string, number>();
    for (const { place, times } of await flow.countRuns(() => importFile(flow, file)))
      counts.set(place, Math.max(times, counts.get(place) ?? 0));
    await flow.expect(
      `导入一张 ${layers} 层、每层 2 个节点的图，没有环。`,
      async () => (await links(flow)).length,
      file.edges.length,
      { said: (value) => `有 ${value} 条连线`, hint },
    );
    return counts;
  };
  const small = await runs(12);
  const large = await runs(16);
  const [place, times] = [...large].reduce((most, item) => (item[1] > most[1] ? item : most));
  const before = small.get(place) ?? 1;
  // 层数多三分之一。每个节点只走一遍时，最费的写法也只多几倍；每条路都走一遍，正好多 16 倍
  if (times / before > 8)
    flow.fail(
      '导入 12 层和 16 层的图，每层 2 个节点，每条连线都要查一次环。数执行得最多的那一行。',
      '层数多三分之一，执行次数跟着多几倍',
      `从 ${before} 次变成 ${times} 次，多了 ${Math.round(times / before)} 倍。同一个节点会从很多条路走到，每条路都重新走了一遍`,
      `执行得最多的是 ${place}`,
    );

  const { edges, ...rest } = layered(16);
  await importFile(flow, {
    ...rest,
    edges: [...edges, link('back', 'a15.decision → a0.previous')],
  });
  await flow.expect(
    '在 16 层的图里加一条从最后一层回到第一层的连线，再导入。',
    async () => (await status(flow)).includes('回到源节点'),
    true,
    { said: (value) => (value ? '导入失败，原因是成环' : '没有发现环'), hint },
  );
});

requirement(
  '文件有错时说明是哪一处，没接的必接端口和没填的参数会列出来，但不拦着保存',
  async (flow) => {
    const nodes = [step('one', 'region', 0, 0), step('two', 'amount', 300, 0)];
    const go = link('go', 'one.decision → two.previous');
    // 相邻两份的说明不一样，上一份留下的状态文字蒙混不过去
    const cases: [string, unknown, string][] = [
      ['version 是 9 的文件', { version: 9, nodes: [], edges: [] }, '版本'],
      [
        '两个节点编号相同的文件',
        { version: 2, nodes: [nodes[0], { ...nodes[1], id: 'one' }], edges: [] },
        '第 2 个节点',
      ],
      ['version 写成 "valueOf" 的文件', { version: 'valueOf', nodes: [], edges: [] }, '版本'],
      [
        '连线接到不存在的端口的文件',
        { version: 2, nodes, edges: [go, link('lost', 'one.decision → two.nowhere')] },
        '第 2 条连线',
      ],
      [
        '参数类型不对的文件',
        { version: 2, nodes: [nodes[0], { ...nodes[1], params: { limit: '很多' } }], edges: [] },
        '第 2 个节点',
      ],
      [
        '连线终点写成输出端口的文件',
        { version: 2, nodes, edges: [go, link('lost', 'one.decision → two.decision')] },
        '第 2 条连线',
      ],
      [
        '两条连线编号相同的文件',
        {
          version: 2,
          nodes,
          edges: [go, { ...go, sourceHandle: 'citation', targetHandle: 'citation' }],
        },
        '第 2 条连线',
      ],
      [
        '每晚上限写成 1e999 的文件',
        JSON.stringify({ version: 2, nodes, edges: [] }).replace('650', '1e999'),
        'limit',
      ],
      ['少了一半的 JSON', '{"version": 2, "nodes": [', 'JSON'],
      [
        '连线首尾成环的文件',
        { version: 2, nodes, edges: [go, link('back', 'two.decision → one.previous')] },
        '第 2 条连线',
      ],
      [
        '条件分支没有写 cases 的文件',
        {
          version: 2,
          nodes: [nodes[0], { ...step('fork', 'branch', 300, 0), params: { field: 'result' } }],
          edges: [],
        },
        '第 2 个节点',
      ],
    ];
    const before = (await flow.nodes()).map(({ id }) => id);
    for (const [name, file, place] of cases) {
      const action = `导入一份${name}。`;
      const hint = lesson.where(place === '版本' ? 'migrate' : 'readDocument');
      await importFile(flow, file);
      await flow.expect(action, async () => (await flow.nodes()).map(({ id }) => id), before, {
        said: (value) => `画布上的节点是 ${list(value)}`,
        hint,
      });
      await expectLinks(flow, action, [FIRST], hint);
      const message = await status(flow);
      if (!message.includes('失败') || !message.includes(place))
        flow.fail(
          action,
          `状态文字说明导入失败，并指出「${place}」`,
          `状态文字是「${message}」`,
          hint,
        );
    }

    // 没画完的图也要能打开、能保存
    await open(
      flow,
      [
        step('source', 'policy', -300, 0),
        ...nodes.map((node) => ({ ...node, id: `${node.id}-card` })),
      ],
      [link('go', 'one-card.decision → two-card.previous')],
    );
    const action =
      '打开一张没画完的图：one-card 和 two-card 的「制度条款」都空着，「上游结论」不是必接的。';
    const where = lesson.where('findUnfinished');
    const unfinished = () =>
      flow.page.run(() =>
        [...document.querySelectorAll('ul[aria-label="还没完成"] li')].map(
          (item) => item.textContent,
        ),
      );
    const expectUnfinished = async (when: string, ids: string[]) => {
      const rows = await unfinished();
      const right =
        rows.length === ids.length &&
        ids.every((id) => rows.some((row) => row.includes(id) && row.includes('制度条款')));
      if (!right)
        flow.fail(
          when,
          `「还没完成」里列出 ${list(ids.map((id) => `${id} 的「制度条款」`))}`,
          `列出的是：${list(rows)}`,
          where,
        );
    };
    await expectUnfinished(action, ['one-card', 'two-card']);
    for (const when of [action, '再点「导出到文本框」。']) {
      if (when !== action) await exportText(flow);
      const message = await status(flow);
      if (
        !message.includes('one-card') ||
        !message.includes('two-card') ||
        message.includes('失败')
      )
        flow.fail(
          when,
          '状态文字说明做完了，并指出 one-card 和 two-card 还有端口没接',
          `状态文字是「${message}」`,
          where,
        );
    }
    await drag(flow, 'source.citation → one-card.citation');
    await expectUnfinished('把读取制度接到 one-card 的「制度条款」。', ['two-card']);

    await open(flow, [step('fork', 'branch', 0, 0)], []);
    await retype(flow, 'fork', '');
    await flow.expect(
      '打开只有一个条件分支的图，清空「按哪个字段分」。',
      async () => {
        const rows = await unfinished();
        return ['判断依据', '按哪个字段分'].filter((label) =>
          rows.some((row) => row.includes('fork') && row.includes(label)),
        );
      },
      ['判断依据', '按哪个字段分'],
      { said: (value) => `「还没完成」里提到 fork 的 ${list(value)}`, hint: where },
    );
  },
);

// ---- 连线的删除和改接 ----

/** 图里要是留着不合规则的连线，存成文件以后自己都打不开 */
async function expectReopens(flow: FlowPage, action: string, hint: string) {
  const text = await exportText(flow);
  await importFile(flow, text);
  const message = await status(flow);
  if (message.includes('失败'))
    flow.fail(
      `${action}然后导出，再把导出的内容导入。`,
      '能打开自己存的文件',
      `状态文字是「${message}」`,
      hint,
    );
}

const TWO = ['核对地区 · 结论 → 核对金额 · 上游结论', FIRST];

requirement('能用连线上的按钮、清单里的按钮删线，删节点时它的线一起删掉', async (flow) => {
  await drag(flow, 'region.decision → amount.previous');
  await expectLinks(flow, '接上第二条连线。', TWO, ruleHint());
  // 按钮可以一直显示，也可以选中连线才显示，取离第一条线中点最近的一个
  const nearest = () =>
    flow.page.run(() => {
      const path = document.querySelector<SVGPathElement>('path.react-flow__edge-path')!;
      const { x, y } = path
        .getPointAtLength(path.getTotalLength() / 2)
        .matrixTransform(path.getScreenCTM()!);
      return [...document.querySelectorAll('.react-flow__edgelabel-renderer button')]
        .map((item) => {
          const box = item.getBoundingClientRect();
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        })
        .map((point) => ({ ...point, away: Math.hypot(point.x - x, point.y - y) }))
        .toSorted((a, b) => a.away - b.away)[0];
    });
  let button = await nearest();
  if (!button || button.away > 40) {
    await flow.clickEdge(0);
    button = await nearest();
  }
  if (!button || button.away > 40)
    return flow.fail(
      '点一下第一条连线。',
      '线的中点有一个删除按钮',
      button ? `最近的按钮离中点 ${Math.round(button.away)} 像素` : '画布上没有删除按钮',
      lesson.where('onEdgesChange', 'RemovableEdge'),
    );
  await flow.page.click(button);
  await expectLinks(
    flow,
    '点连线上的删除按钮。',
    [TWO[0]!],
    lesson.where('RemovableEdge', 'removeEdge'),
  );
  await flow.clickButton(`删除 ${TWO[0]}`);
  await expectLinks(flow, '点清单里剩下那条连线的「删除」。', [], lesson.where('removeEdge'));
  await flow.restart();

  await drag(flow, 'region.decision → amount.previous');
  await drag(flow, 'amount.decision → draft.decision');
  await flow.page.click(await flow.center('.react-flow__node[data-id="region"] h3', '节点 region'));
  await flow.page.press('Backspace');
  const action = '点核对地区的标题，再按退格键。它接着两条连线，另外还有一条连线不经过它。';
  await flow.expect(
    action,
    async () => (await flow.nodes()).map(({ id }) => id).toSorted(),
    ['amount', 'branch', 'draft', 'policy'],
    { said: (value) => `画布上的节点是 ${list(value)}`, hint: lesson.where('onNodesChange') },
  );
  await expectLinks(
    flow,
    action,
    ['核对金额 · 结论 → 起草通知 · 核对结论'],
    lesson.where('onEdgesChange'),
  );

  // 页面里别的代码也能改节点。画布这时不会顺带删线
  await flow.restart();
  await drag(flow, 'region.decision → amount.previous');
  await drag(flow, 'amount.decision → draft.decision');
  const nodeHint = lesson.where('changeNodes', 'onNodesChange');
  await flow.removeNodeByCode('region');
  await expectLinks(
    flow,
    '不按删除键，在代码里用 useReactFlow() 的 setNodes 去掉核对地区。',
    ['核对金额 · 结论 → 起草通知 · 核对结论'],
    nodeHint,
  );
  await flow.updateNodeByCode('draft', '{"id":"notice"}');
  await expectReopens(flow, '在代码里用 updateNode 把起草通知的编号改成 notice。', nodeHint);
});

/** 把一条连线的一端拖到某个端口 */
async function moveEnd(flow: FlowPage, id: string, end: 'source' | 'target', to: Point) {
  const from = await flow.center(
    `.react-flow__edge[data-id="${id}"] .react-flow__edgeupdater-${end}`,
    `连线 ${id} ${end === 'source' ? '起点' : '终点'}上的改接把手`,
  );
  await flow.page.drag(from, to);
}

requirement('拖动连线的一端可以改接，编号不变，不能接时保留原来的连线', async (flow) => {
  const hint = () => lesson.where('reconnect');
  await open(
    flow,
    [
      step('first', 'policy', 0, 0),
      step('second', 'policy', 0, 200),
      step('region', 'region', 340, 0),
      step('amount', 'amount', 680, 60),
    ],
    [
      link('keep', 'region.decision → amount.previous'),
      link('move', 'first.citation → region.citation'),
    ],
  );
  const ends = async () => {
    const lines = await flow.page.run(() =>
      [...document.querySelectorAll('.react-flow__edge')].map(
        (edge) => edge.getAttribute('data-id') ?? '',
      ),
    );
    return lines.toSorted();
  };
  const startsAt = (node: string) =>
    flow.page.run((id: string) => {
      const port = document
        .querySelector(`.react-flow__node[data-id="${id}"] .react-flow__handle.source`)!
        .getBoundingClientRect();
      return [
        ...document.querySelectorAll<SVGPathElement>(
          '.react-flow__edge path.react-flow__edge-path',
        ),
      ].some((path) => {
        const start = path.getPointAtLength(0).matrixTransform(path.getScreenCTM()!);
        return Math.hypot(start.x - port.right, start.y - port.y - port.height / 2) < 12;
      });
    }, node);

  await moveEnd(flow, 'move', 'source', await flow.handle('second', 'source', 'citation'));
  const action = '「制度条款」只能接一条线。把这条线的起点从第一个读取制度拖到第二个。';
  await flow.expect(
    action,
    async () => [await startsAt('first'), await startsAt('second')],
    [false, true],
    {
      said: ([first, second]) =>
        second
          ? first
            ? '两个读取制度都接着线'
            : '连线从第二个读取制度出发'
          : first
            ? '连线还从第一个读取制度出发'
            : '连线不见了',
      hint: hint(),
    },
  );
  await flow.expect(action, ends, ['keep', 'move'], {
    said: (value) => `连线的编号是 ${list(value)}`,
    hint: hint(),
  });

  await moveEnd(flow, 'move', 'target', await flow.handle('amount', 'target', 'previous'));
  await expectLinks(
    flow,
    '把这条线的终点拖到核对金额的「上游结论」，类型对不上。',
    ['核对地区 · 结论 → 核对金额 · 上游结论', '读取制度 · 适用条款 → 核对地区 · 制度条款'],
    hint(),
  );
  await flow.expect(
    '改接被拒绝以后。',
    async () => (await status(flow)).includes('数据类型不一致'),
    true,
    {
      said: (value) => (value ? '状态文字说明了类型不一致' : '状态文字没有说明原因'),
      hint: lesson.where('explain', 'Canvas'),
    },
  );

  const again = '改接结束后，再从第一个读取制度往「制度条款」接一条新线。那里已经有一条了。';
  await flow.connect('first', 'region', { from: 'citation', to: 'citation', hold: true });
  await flow.expect(`${again}还没有松手。`, () => mark(flow, 'region', 'citation'), '标成不能接', {
    said: (value) => `端口${value}`,
    hint: '去看：Canvas.tsx 的 onReconnectEnd，改接结束有没有清空记下的编号',
  });
  await flow.page.up(await flow.handle('region', 'target', 'citation'));
  await flow.page.settle();
  await expectLinks(
    flow,
    again,
    ['核对地区 · 结论 → 核对金额 · 上游结论', '读取制度 · 适用条款 → 核对地区 · 制度条款'],
    lesson.where('Canvas'),
  );
});

requirement('只用键盘能接线、删线，缩放按钮看得见图标、有中文名称', async (flow) => {
  await flow.page.run(() =>
    document.querySelector<HTMLElement>('.connection-panel select')!.focus(),
  );
  await flow.page.press('Tab');
  await flow.page.press('Tab');
  await flow.page.press('Enter');
  await expectLinks(flow, '在「连接端口」面板里按 Tab 到「添加连线」，按回车。', TWO, ruleHint());

  await flow.page.run(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    document.body.focus();
    getSelection()?.setPosition(document.body, 0);
  });
  let name: string | null = null;
  for (let presses = 0; presses < 40 && name === null; presses++) {
    await flow.page.press('Tab');
    name = await flow.page.run(() =>
      document.activeElement?.classList.contains('react-flow__edge')
        ? (document.activeElement.getAttribute('aria-label') ?? '')
        : null,
    );
  }
  if (name === null)
    return flow.fail(
      '从页面开头按 40 次 Tab。',
      '焦点会停在连线上',
      '焦点没有到过连线',
      lesson.where('Canvas'),
    );
  if (!/\p{Script=Han}/u.test(name))
    flow.fail(
      '按 Tab 到连线，读它的名称。',
      '有中文的可访问名称',
      name ? `名称是「${name}」` : '没有名称',
      lesson.where('toFlowEdge'),
    );
  await flow.page.press('Enter');
  await flow.page.press('Delete');
  await flow.expect(
    '焦点在一条连线上，按回车选中，再按 Delete。',
    async () => (await links(flow)).length,
    1,
    { said: (value) => `还有 ${value} 条连线`, hint: lesson.where('onEdgesChange', 'Canvas') },
  );

  const buttons = await flow.page.run(() =>
    [...document.querySelectorAll('.react-flow__controls-button')].map((button) => {
      const icon = button.querySelector('svg')?.getBoundingClientRect();
      const color = (element: Element | null, name: 'fill' | 'backgroundColor') =>
        element ? getComputedStyle(element)[name] : '';
      return {
        name: (button.getAttribute('aria-label') ?? button.getAttribute('title') ?? '').trim(),
        width: Math.round(Math.max(icon?.width ?? 0, icon?.height ?? 0)),
        sameColor:
          color(button.querySelector('svg path'), 'fill') === color(button, 'backgroundColor'),
      };
    }),
  );
  const names = buttons.map(({ name }) => name);
  for (const name of ['放大', '缩小', '适应画布'])
    if (!names.includes(name))
      flow.fail(
        '看画布左下角的缩放控件。',
        '三个按钮的名称是 放大、缩小、适应画布',
        `名称是 ${list(names)}`,
        lesson.where('labels', 'Canvas'),
      );
  for (const { name, width, sameColor } of buttons)
    if (width < 8 || sameColor)
      flow.fail(
        `看「${name}」按钮里的图标。`,
        '图标不小于 8 像素，颜色和按钮底色不同',
        sameColor ? '图标和按钮底色一样' : `图标缩到了 ${width} 像素`,
        '去看：src/style.css 里对 button 的全局样式',
      );
  const before = await flow.viewport();
  await flow.clickButton('放大');
  await flow.expect('点「放大」。', async () => (await flow.viewport()).zoom > before.zoom, true, {
    said: (value) => (value ? '画布放大了' : '画布没有放大'),
  });
});

// ---- 保存 ----

/** 两份文件第一处不同的地方，写成「nodes[1].params」这样的位置 */
function firstDifference(actual: unknown, expected: unknown, at = ''): [string, string, string] {
  if (
    typeof actual === 'object' &&
    typeof expected === 'object' &&
    actual !== null &&
    expected !== null &&
    Array.isArray(actual) === Array.isArray(expected)
  ) {
    const [left, right] = [actual, expected] as Record<string, unknown>[];
    for (const key of new Set([...Object.keys(right!), ...Object.keys(left!)]))
      if (!isDeepStrictEqual(left![key], right![key])) {
        const place = Array.isArray(expected) ? `${at}[${key}]` : at ? `${at}.${key}` : key;
        return firstDifference(left![key], right![key], place);
      }
  }
  return [at || '整份文件', quote(expected), quote(actual).slice(0, 300)];
}

function expectSameFile(
  flow: FlowPage,
  action: string,
  actual: unknown,
  expected: unknown,
  where: string,
) {
  if (isDeepStrictEqual(actual, expected)) return;
  const [place, wanted, got] = firstDifference(actual, expected);
  flow.fail(action, `${place} 是 ${wanted}`, got, lesson.where(where));
}

requirement('导出的文件只有图的内容，第 1 版的文件和后端的样例也能打开', async (flow) => {
  const saveHint = lesson.where('toDocument');
  await drag(flow, 'region.decision → amount.previous');
  await retype(flow, 'amount', '800');
  await flow.dragBy(
    await flow.center('.react-flow__node[data-id="amount"] h3', '节点 amount 的标题'),
    40,
    60,
  );
  const amount = await flow.node('amount');
  const action = '接一条线，把每晚上限改成 800，拖动并选中核对金额，再导出。';
  const file = await exportFile(flow);
  const same = (name: string, actual: unknown, expected: unknown) => {
    if (!isDeepStrictEqual(actual, expected))
      flow.fail(action, `${name}是 ${quote(expected)}`, quote(actual), saveHint);
  };
  same('文件的字段', Object.keys(file).toSorted(), ['edges', 'nodes', 'version']);
  same('version ', file.version, 2);
  const saved = file.nodes.find((node) => node['id'] === 'amount');
  same('核对金额的字段', Object.keys(saved ?? {}).toSorted(), ['id', 'kind', 'params', 'position']);
  same('核对金额的种类和参数', [saved!['kind'], saved!['params']], ['amount', { limit: 800 }]);
  const { x, y } = saved!['position'] as Point;
  if (Math.abs(x - amount.x) > 1 || Math.abs(y - amount.y) > 1)
    flow.fail(
      action,
      `核对金额的位置是画布上的 (${Math.round(amount.x)}, ${Math.round(amount.y)})`,
      `(${Math.round(x)}, ${Math.round(y)})`,
      saveHint,
    );
  same('每条连线的字段', [...new Set(file.edges.flatMap((edge) => Object.keys(edge)))].toSorted(), [
    'id',
    'source',
    'sourceHandle',
    'target',
    'targetHandle',
  ]);
  same(
    '两条连线的端点',
    file.edges.map(
      (edge) => `${edge.source}.${edge.sourceHandle} → ${edge.target}.${edge.targetHandle}`,
    ),
    ['policy.citation → region.citation', 'region.decision → amount.previous'],
  );

  await importFile(flow, file);
  const again = await exportFile(flow);
  expectSameFile(flow, '把导出的文件原样导入，再导出一次。', again, file, 'readDocument');

  const old = {
    version: 1,
    nodes: ['policy', 'region', 'amount', 'branch', 'draft'].map((kind, index) => ({
      id: `${kind}-node`,
      kind,
      position: { x: index * 280, y: 40 },
    })),
    edges: [
      link('read', 'policy-node.citation → region-node.citation'),
      link('check', 'region-node.citation → amount-node.citation'),
      // branch 的输入端口那时叫 decision，draft 的同名端口没有改
      link('route', 'amount-node.decision → branch-node.decision'),
      link('draft-link', 'amount-node.decision → draft-node.decision'),
    ],
  };
  await importFile(flow, old);
  const opening =
    '导入一份第 1 版的文件：5 个节点都没有 params，有 4 条连线，条件分支的输入端口用的是旧名字 decision。';
  const hint = lesson.where('migrate', 'migrations', 'readDocument');
  await flow.expect(
    opening,
    async () => [(await flow.nodes()).length, (await links(flow)).length],
    [5, 4],
    { said: ([nodes, edges]) => `画布上有 ${nodes} 个节点、${edges} 条连线`, hint },
  );
  const upgraded = {
    version: 2,
    nodes: old.nodes.map((node) => ({ ...node, params: steps[node.kind]!.params })),
    edges: old.edges.map((edge) =>
      edge.id === 'route' ? { ...edge, targetHandle: 'value' } : edge,
    ),
  };
  expectSameFile(flow, `${opening}再导出。`, await exportFile(flow), upgraded, 'migrate');
  await importFile(flow, { ...upgraded, edges: old.edges });
  expectSameFile(
    flow,
    '导入一份第 2 版的文件，条件分支的输入端口也用旧名字 decision，再导出。',
    await exportFile(flow),
    upgraded,
    'renameBranchInput',
  );

  // 4.16 的样例，只含两边都有的 branch。字段名、端口名和参数名写回去要一样
  const shared = JSON.parse(
    readFileSync(join(import.meta.dirname, 'shared.json'), 'utf8'),
  ) as unknown;
  await importFile(flow, shared);
  const opened = '导入后端的样例 shared.json：两个条件分支，route 的「对照」出口接到 urgent。';
  await expectLinks(flow, opened, ['条件分支 · 对照 → 条件分支 · 判断依据'], hint);
  expectSameFile(flow, `${opened}再导出。`, await exportFile(flow), shared, 'toDocument');

  await open(flow, [step('cost', 'amount', 0, 0)], []);
  await flow.updateNodeByCode('cost', '{"data":{"kind":"amount","params":{"limit":1e999}}}');
  await exportText(flow);
  await flow.expect(
    '在代码里把每晚上限改成无穷大，再点「导出到文本框」。JSON 里写不出无穷大。',
    async () => (await status(flow)).includes('失败'),
    true,
    {
      said: (value) => (value ? '状态文字说明导出失败' : '状态文字没有说导出失败'),
      hint: lesson.where('writeDocument', 'exportText'),
    },
  );
});

requirement('不认识的节点显示成占位卡片，导出时原样写回', async (flow) => {
  const strange = {
    id: 'price',
    kind: 'price-lookup',
    position: { x: 300, y: 40 },
    params: { city: '杭州', nights: 2 },
    note: '由新版本保存',
  };
  // 种类恰好和 JavaScript 对象自带的方法同名，也没有 params
  const awkward = { id: 'odd', kind: 'toString', position: { x: 300, y: 260 } };
  const file = {
    version: 2,
    nodes: [step('policy', 'policy', 0, 0), strange, awkward, step('draft', 'draft', 620, 20)],
    edges: [
      link('in', 'policy.citation → price.source'),
      link('out', 'price.quote → draft.decision'),
    ],
  };
  await importFile(flow, file);
  const action =
    '导入一份文件，里面有两个这个版本没有登记的节点：price-lookup 前后各接着一条线，toString 单独放着。';
  const hint = lesson.where('readNode');
  await flow.expect(action, async () => (await flow.nodes()).length, 4, {
    said: (value) => `画布上有 ${value} 个节点`,
    hint,
  });
  const { text } = await flow.node('price');
  if (!text.includes('price-lookup'))
    flow.fail(
      action,
      '占位卡片上写着 price-lookup',
      `卡片上是「${text}」`,
      lesson.where('UnknownCard'),
    );
  await flow.expect(action, () => flow.drawnEdges(), 2, {
    said: (value) => `画布上画着 ${value} 条连线`,
    hint: lesson.where('UnknownCard'),
  });
  const same = `${action}什么都不改，直接导出。`;
  expectSameFile(flow, same, await exportFile(flow), file, 'toDocument');

  await open(
    flow,
    [
      step('one', 'policy', 0, 0),
      step('two', 'policy', 0, 200),
      { ...strange, position: { x: 320, y: 40 } },
    ],
    [
      link('first', 'one.citation → price.citation'),
      link('second', 'two.citation → price.citation'),
    ],
  );
  await flow.updateNodeByCode(
    'price',
    '{"type":"step","data":{"kind":"amount","params":{"limit":650}}}',
  );
  await expectReopens(
    flow,
    '不认识的节点上接着两条线，在代码里把它换成核对金额，那里的「制度条款」只能接一条。',
    lesson.where('changeNodes', 'onNodesChange'),
  );
});
