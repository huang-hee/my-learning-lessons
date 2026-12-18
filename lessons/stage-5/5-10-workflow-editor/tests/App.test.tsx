import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NodeChangeset, type ReactFlowProps } from '@xyflow/react';
import { afterEach, expect, test as vitestTest, vi } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import type * as HistoryModule from '../solution/src/history.ts';
import type * as OperationsModule from '../solution/src/operations.ts';
import type * as StorageModule from '../solution/src/storage.ts';
import { initial, type Workflow } from '../solution/src/workflow.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

let canvas: ReactFlowProps;

vi.mock('@xyflow/react', async (importOriginal) => {
  const flow = await importOriginal<typeof import('@xyflow/react')>();
  return {
    ...flow,
    ReactFlow: (props: ReactFlowProps) => {
      // jsdom 不处理画布几何，拖动用真实画布的回调模拟。
      canvas = props;
      return <flow.ReactFlow {...props} />;
    },
  };
});

function load<T>(name: string): Promise<T> {
  return import(join(target, 'src', name)) as Promise<T>;
}

const { App } = await load<typeof AppModule>('App.tsx');
const { edit, start } = await load<typeof HistoryModule>('history.ts');
const { duplicate, layout } = await load<typeof OperationsModule>('operations.ts');
const { parse, serialize } = await load<typeof StorageModule>('storage.ts');

class JudgeFailure extends Error {}

function verify(actual: unknown, expected: unknown, context: string) {
  try {
    expect(actual).toEqual(expected);
  } catch {
    throw new JudgeFailure(
      `${context}\n期望：${JSON.stringify(expected) ?? '未返回值'}\n实际：${JSON.stringify(actual) ?? '未返回值'}`,
    );
  }
}

function test(name: string, check: () => void) {
  vitestTest(name, () => {
    try {
      check();
    } catch (error) {
      if (error instanceof JudgeFailure) throw error;
      throw new JudgeFailure(
        '执行这条要求时中断。检查涉及的操作和返回值，用 --verbose 查看出错位置。\n期望：完成操作并返回结果\n实际：操作抛出异常',
        { cause: error },
      );
    }
  });
}

function applyBrokenJson() {
  const button = screen.getByRole('button', { name: '应用 JSON' });
  const message =
    '点击「应用 JSON」处理截断的 JSON 时中断。检查解析失败的分支。\n期望：提示输入无效并保留当前画布\n实际：操作抛出异常';
  let failure: JudgeFailure | undefined;
  // React 通过窗口的 error 事件报告点击处理函数抛出的异常。
  function onError(event: ErrorEvent) {
    event.preventDefault();
    failure ??= new JudgeFailure(message, { cause: event.error });
  }

  window.addEventListener('error', onError);
  try {
    fireEvent.click(button);
  } catch (cause) {
    failure ??= new JudgeFailure(message, { cause });
  } finally {
    window.removeEventListener('error', onError);
  }
  if (failure) throw failure;
}

const sample = (): Workflow => structuredClone(initial);
const position = (x: number) =>
  ({ type: 'positions', positions: new Map([['policy', { x, y: 72 }]]) }) as const;
const xOf = (graph: Workflow) => graph.nodes.find((node) => node.id === 'policy')?.position.x;

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function renderEditor() {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  render(<App />);
}

test('画布显示节点，添加按钮更新节点列表', () => {
  renderEditor();
  verify(screen.getAllByRole('checkbox').length, 4, '打开编辑器后查找流程节点。');
  fireEvent.click(screen.getByRole('button', { name: '添加节点' }));
  verify(screen.getAllByRole('checkbox').length, 5, '添加当前类型后，侧栏应该出现一个新节点。');
  verify(
    document.querySelectorAll('.react-flow__node').length,
    5,
    '新节点也应出现在实际 React Flow 画布中。',
  );
});

test('拖动期间持续预览，松手后只撤销一次', () => {
  const beginning = edit(start(sample()), { type: 'beginDrag' });
  const preview = edit(edit(beginning, position(10)), position(30));
  verify(xOf(preview.present), 30, '画布要即时使用最新位置。');
  const finished = edit(preview, { type: 'endDrag' });
  const undone = edit(finished, { type: 'undo' });
  const redone = edit(undone, { type: 'redo' });
  verify(
    [xOf(undone.present), xOf(redone.present)],
    [0, 30],
    '撤销应回到起点，重做应回到最终位置。',
  );

  renderEditor();
  const findPolicy = () => canvas.nodes?.find((node) => node.id === 'policy');
  const startX = findPolicy()!.position.x;
  const dimensions = { width: 192, height: 70 };
  const undo = screen.getByRole<HTMLButtonElement>('button', { name: '撤销' });
  const redo = screen.getByRole<HTMLButtonElement>('button', { name: '重做' });
  act(() => {
    canvas.onNodesChange?.(new NodeChangeset([{ type: 'dimensions', id: 'policy', dimensions }]));
  });
  verify(undo.disabled, true, '测量卡片尺寸无需提交一次编辑。');

  function dragBy(first: number, last: number) {
    const node = findPolicy()!;
    act(() => canvas.onNodeDragStart?.(new MouseEvent('mousedown'), node, [node]));
    for (const [distance, dragging] of [
      [first, true],
      [last, true],
      [last, false],
    ] as const) {
      const position = { x: node.position.x + distance, y: node.position.y };
      act(() => {
        canvas.onNodesChange?.(
          new NodeChangeset([{ type: 'position', id: node.id, position, dragging }]),
        );
      });
      verify(findPolicy()?.position.x, position.x, '画布收到坐标通知后应显示相应位置。');
      verify(findPolicy()?.measured, dimensions, '拖动更新坐标时应保留已测量的节点尺寸。');
    }
    act(() => {
      const moved = findPolicy()!;
      canvas.onNodeDragStop?.(new MouseEvent('mouseup'), moved, [moved]);
    });
  }

  dragBy(20, 80);
  fireEvent.click(undo);
  verify(
    [findPolicy()?.position.x, undo.disabled],
    [startX, true],
    '画布上的多批拖动坐标应合为一步，撤销一次就回到最初位置。',
  );
  fireEvent.click(redo);
  verify(findPolicy()?.position.x, startX + 80, '一次重做应恢复画布的最终位置。');
  fireEvent.click(undo);
  verify(findPolicy()?.measured, dimensions, '来回切换历史快照时应保留当前卡片的测量值。');
  dragBy(34, 45);
  fireEvent.click(undo);
  verify(findPolicy()?.position.x, startX, '撤销后再拖动，仍能用一次撤销回到起点。');
});

test('撤销后编辑会清空旧分支，且历史文档保持原样', () => {
  const input = sample();
  const first = edit(start(input), position(10));
  const undone = edit(first, { type: 'undo' });
  const newBranch = edit(undone, position(-20));
  verify(
    [xOf(input), xOf(first.present), xOf(undone.present)],
    [0, 10, 0],
    '修改坐标以后，旧快照仍应保留各自的值。',
  );
  verify(
    xOf(edit(newBranch, { type: 'redo' }).present),
    -20,
    '新编辑覆盖未来分支，重做无法回到旧分支。',
  );

  renderEditor();
  const originalRegion = screen.getByRole('checkbox', { name: /核对地区/ });
  const add = screen.getByRole('button', { name: '添加节点' });
  fireEvent.click(add);
  const addedRegion = screen
    .getAllByRole('checkbox', { name: /核对地区/ })
    .find((checkbox) => checkbox !== originalRegion);
  verify(Boolean(addedRegion), true, '添加「核对地区」后，侧栏应出现第二个同类型节点。');
  fireEvent.click(addedRegion!);
  fireEvent.click(screen.getByRole('button', { name: '撤销' }));
  fireEvent.change(screen.getByRole('combobox', { name: '节点类型' }), {
    target: { value: 'draft' },
  });
  fireEvent.click(add);
  const drafts = screen.getAllByRole<HTMLInputElement>('checkbox', { name: /起草通知/ });
  verify(
    drafts.map((checkbox) => checkbox.checked),
    [false, false],
    '撤销后新增的节点不应继承旧节点的选中状态。',
  );
  fireEvent.click(screen.getByRole('button', { name: '移除选中' }));
  verify(
    screen.getAllByRole('checkbox', { name: /起草通知/ }).length,
    2,
    '移除选中时应保留没有勾选的新节点。',
  );
});

test('拖回原位后松手不增加历史也不丢失重做', () => {
  const first = edit(start(sample()), position(10));
  const undone = edit(first, { type: 'undo' });
  const begun = edit(undone, { type: 'beginDrag' });
  const finished = edit(edit(edit(begun, position(15)), position(0)), { type: 'endDrag' });
  verify(
    xOf(edit(finished, { type: 'redo' }).present),
    10,
    '坐标回到拖动开始时的位置，没有新编辑。',
  );
  verify(finished.past.length, 0, '历史仍应停在最初文档。');
});

test('复制子图换新节点和边的 ID，只复制内部连线', () => {
  const selectedIds = ['region', 'amount'];
  let graph = sample();
  for (let copy = 0; copy < 2; copy++) {
    const previous = structuredClone(graph);
    const copied = duplicate(graph, new Set(selectedIds));
    verify(graph, previous, '复制过程应保留原文档，供撤销时使用。');
    const nodes = new Map(copied.nodes.map((node) => [node.id, node]));
    const edges = new Map(copied.edges.map((edge) => [edge.id, edge]));
    verify(copied.nodes.length, previous.nodes.length + 2, '一次应复制两个选中的节点。');
    verify(copied.edges.length, previous.edges.length + 1, '一次只应复制选区内的一条连线。');
    verify(nodes.size, copied.nodes.length, '每次复制都应分配未使用的节点 ID。');
    verify(edges.size, copied.edges.length, '每次复制都应分配未使用的连线 ID。');
    verify(
      previous.nodes.map((node) => nodes.get(node.id)),
      previous.nodes,
      '已有节点应留在原有位置。',
    );
    verify(
      previous.edges.map((edge) => edges.get(edge.id)),
      previous.edges,
      '已有连线应保留端点和端口。',
    );

    const newNodes = copied.nodes.filter((node) =>
      previous.nodes.every((old) => old.id !== node.id),
    );
    const newEdges = copied.edges.filter((edge) =>
      previous.edges.every((old) => old.id !== edge.id),
    );
    const mapping = new Map<string, string>();
    for (const id of selectedIds) {
      const original = previous.nodes.find((node) => node.id === id)!;
      const [replica, ...others] = newNodes.filter((node) => node.kind === original.kind);
      verify([Boolean(replica), others.length], [true, 0], `「${id}」应有一个同种类的新副本。`);
      verify(
        replica!.position.x !== original.position.x || replica!.position.y !== original.position.y,
        true,
        '副本应与对应原节点错开位置。',
      );
      mapping.set(id, replica!.id);
    }
    verify(
      newEdges.map(({ source, sourceHandle, target, targetHandle }) => [
        source,
        sourceHandle,
        target,
        targetHandle,
      ]),
      [[mapping.get('region'), 'citation', mapping.get('amount'), 'citation']],
      '副本边的两端都应指向新节点，端口名保持不变。',
    );
    graph = copied;
  }
});

test('自动布局让依赖从左到右，同层节点不重叠', () => {
  const graph = sample();
  const branched: Workflow = {
    ...graph,
    nodes: [
      ...graph.nodes.slice().reverse(),
      { id: 'parallel', kind: 'region', position: { x: 0, y: 0 } },
    ],
    edges: [
      ...graph.edges,
      {
        id: 'parallel-link',
        source: 'policy',
        sourceHandle: 'citation',
        target: 'parallel',
        targetHandle: 'citation',
      },
      {
        id: 'shortcut',
        source: 'policy',
        sourceHandle: 'citation',
        target: 'amount',
        targetHandle: 'citation',
      },
    ],
  };
  const arranged = layout(branched);
  const lookup = new Map(arranged.nodes.map((node) => [node.id, node.position]));
  verify(
    arranged.edges.every((edge) => lookup.get(edge.source)!.x < lookup.get(edge.target)!.x),
    true,
    '每条边的前置节点应在目标左侧。',
  );
  verify(arranged.edges, branched.edges, '布局只调整坐标，保留边和端口。');
  verify(lookup.get('parallel')?.x, lookup.get('region')?.x, '两个同深度节点放在同一列。');
  verify(
    Math.abs(lookup.get('parallel')!.y - lookup.get('region')!.y) >= 70,
    true,
    '同列的节点之间须至少容纳一张节点卡片。',
  );
  verify(layout(arranged), arranged, '同一张图重复布局应得到稳定坐标。');
  const first = edit(start(branched), { type: 'commit', update: layout });
  const second = edit(first, { type: 'commit', update: layout });
  verify(second.past.length, first.past.length, '坐标已经排好时，再布局不应增加撤销历史。');
});

test('保存的工作流能恢复坐标和端口，并剥离额外字段', () => {
  const graph = sample();
  const raw = serialize(graph);
  verify((JSON.parse(raw) as { version?: number }).version, 1, '保存格式要带上版本号。');
  verify(parse(raw), { ok: true, graph }, '保存再载入应恢复完整的业务文档。');
  renderEditor();
  fireEvent.click(screen.getByRole('button', { name: '保存到本地' }));
  fireEvent.click(screen.getByRole('button', { name: '添加节点' }));
  fireEvent.click(screen.getByRole('button', { name: '载入本地' }));
  verify(screen.getAllByRole('checkbox').length, 4, '从本地存储恢复之前保存的四个节点。');
  fireEvent.click(screen.getByRole('button', { name: '撤销' }));
  verify(screen.getAllByRole('checkbox').length, 5, '一次撤销可还原载入之前的工作流。');
  const input = {
    ...graph,
    version: 1,
    nodes: graph.nodes.map((node) => ({ ...node, selected: true, dragging: true })),
    edges: graph.edges.map((edge) => ({ ...edge, selected: true })),
  };
  verify(
    parse(JSON.stringify(input)),
    { ok: true, graph },
    '载入时应去掉节点和边上的选中或拖动状态。',
  );
});

test('拒绝坏 JSON、未知版本、重复 ID、悬空边和成环关系', () => {
  const graph = sample();
  verify(parse(JSON.stringify({ ...graph, version: 1 })).ok, true, '先确认载入器可以读有效文档。');
  renderEditor();
  fireEvent.click(screen.getByText('JSON 快照'));
  fireEvent.change(screen.getByLabelText('工作流 JSON'), { target: { value: '{' } });
  applyBrokenJson();
  verify(screen.getAllByRole('checkbox').length, 4, '粘贴损坏 JSON 后，原有节点仍在。');
  verify(
    screen.getByRole('button', { name: '撤销' }).hasAttribute('disabled'),
    true,
    '载入失败不应产生历史。',
  );
  const cyclicNodes = [
    { id: 'a', kind: 'region', position: { x: 0, y: 0 } },
    { id: 'b', kind: 'region', position: { x: 100, y: 0 } },
    { id: 'c', kind: 'region', position: { x: 200, y: 0 } },
  ];
  const cyclicEdges = [
    { id: 'a-b', source: 'a', sourceHandle: 'citation', target: 'b', targetHandle: 'citation' },
    { id: 'b-c', source: 'b', sourceHandle: 'citation', target: 'c', targetHandle: 'citation' },
    { id: 'c-a', source: 'c', sourceHandle: 'citation', target: 'a', targetHandle: 'citation' },
  ];
  const badInputs = [
    ['截断的 JSON', '[{'],
    ['未知版本', JSON.stringify({ ...graph, version: 2 })],
    [
      '未知种类的节点',
      JSON.stringify({ version: 1, nodes: [{ ...graph.nodes[0], kind: 'made-up' }], edges: [] }),
    ],
    ['重复节点', serialize({ ...graph, nodes: [...graph.nodes, graph.nodes[0]!] })],
    [
      '重复边 ID',
      serialize({ ...graph, edges: [...graph.edges, { ...graph.edges[0]!, target: 'amount' }] }),
    ],
    ['悬空边', serialize({ ...graph, nodes: graph.nodes.slice(1) })],
    [
      '错类型端口',
      serialize({ ...graph, edges: [{ ...graph.edges[0]!, sourceHandle: 'decision' }] }),
    ],
    ['间接环', JSON.stringify({ version: 1, nodes: cyclicNodes, edges: cyclicEdges })],
    ['非有限坐标', serialize(graph).replace('"x": 0', '"x": 1e400')],
  ] as const;
  for (const [description, raw] of badInputs) {
    verify(parse(raw).ok, false, `载入时应拒绝${description}。`);
  }
});
