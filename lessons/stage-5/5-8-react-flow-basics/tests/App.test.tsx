import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  EdgeChangeset,
  NodeChangeset,
  type Edge,
  type Node,
  type ReactFlowProps,
  type Viewport,
} from '@xyflow/react';
import { afterEach, beforeEach, test, vi } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';

const canvas = vi.hoisted((): { props: ReactFlowProps; initialized: boolean } => ({
  props: {} satisfies ReactFlowProps,
  initialized: false,
}));

// 保留真实画布，只在组件边界读受控值。节点拖动和连线完成用库实际发出的变更类型驱动，
// 因为 jsdom 没有鼠标命中测试。坐标换算和视口使用真实 React Flow 实例。
vi.mock('@xyflow/react', async (importOriginal) => {
  const real = await importOriginal<typeof import('@xyflow/react')>();
  return {
    ...real,
    ReactFlow(props: ReactFlowProps) {
      canvas.props = props;
      return (
        <real.ReactFlow
          {...props}
          onInit={(instance) => {
            props.onInit?.(instance);
            canvas.initialized = true;
          }}
        />
      );
    },
  };
});

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;

beforeEach(() => {
  canvas.initialized = false;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(440);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(180, 120, 600, 440),
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function check(actual: unknown, expected: unknown, action: string) {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(
      `发生了什么：${action}\n期望：${JSON.stringify(expected)}\n实际：${JSON.stringify(actual) ?? '无值'}`,
    );
  }
}

function runAction(action: string, expected: string, run: () => void) {
  const message = `发生了什么：${action}\n期望：${expected}\n实际：执行时抛出了异常。`;
  let failure: Error | undefined;
  // React 会通过窗口的 error 事件报告点击处理函数抛出的异常。
  function onError(event: ErrorEvent) {
    event.preventDefault();
    failure ??= new Error(message, { cause: event.error });
  }

  window.addEventListener('error', onError);
  try {
    run();
  } catch (cause) {
    failure ??= new Error(message, { cause });
  } finally {
    window.removeEventListener('error', onError);
  }
  if (failure) throw failure;
}

function nodes(): Node[] {
  return canvas.props.nodes ?? [];
}

function edges(): Edge[] {
  return canvas.props.edges ?? [];
}

function edgeEndpoints(list = edges()) {
  return list
    .map(({ source, target }) => [source, target] as const)
    .sort(
      ([leftSource, leftTarget], [rightSource, rightTarget]) =>
        leftSource.localeCompare(rightSource) || leftTarget.localeCompare(rightTarget),
    );
}

function dragQuestion(x: number, y: number) {
  canvas.props.onNodesChange?.(
    new NodeChangeset([{ type: 'position', id: 'question', position: { x, y }, dragging: true }]),
  );
}

function connectToApproval(source: string) {
  canvas.props.onConnect?.({
    source,
    target: 'approval',
    sourceHandle: null,
    targetHandle: null,
  });
}

function changeViewport(next: Viewport) {
  updateCanvas('平移或缩放画布', () => canvas.props.onViewportChange?.(next));
}

function updateCanvas(action: string, update: () => void) {
  runAction(action, '画布收到变更并更新受控状态。', () => act(update));
}

function clickButton(name: string) {
  runAction(`点击「${name}」。`, '按钮可以完成对应的操作。', () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

function clickBlank(x: number, y: number, expected: string) {
  const pane = document.querySelector('.react-flow__pane');
  if (!pane)
    throw new Error(
      '发生了什么：点击画布。\n期望：有可点击的 React Flow 画布。\n实际：未找到画布。',
    );
  runAction(`点击画布空白处 (${x}, ${y})。`, expected, () => {
    fireEvent.click(pane, { clientX: x, clientY: y });
  });
}

test('拖动节点后将新位置写回节点列表', () => {
  render(<App />);
  updateCanvas('连续拖动两个节点', () => {
    dragQuestion(100, 140);
    canvas.props.onNodesChange?.(
      new NodeChangeset([
        { type: 'position', id: 'lookup', position: { x: 200, y: 240 }, dragging: false },
      ]),
    );
  });

  check(
    nodes().map((node) => [node.id, node.position]),
    [
      ['question', { x: 100, y: 140 }],
      ['lookup', { x: 200, y: 240 }],
      ['approval', { x: 32, y: 260 }],
    ],
    '同一轮渲染前连续收到两个节点的位置更新',
  );
});

test('删除选中的连线后将结果写回连线列表', () => {
  render(<App />);
  updateCanvas('选中已有连线', () => {
    canvas.props.onEdgesChange?.(
      new EdgeChangeset([{ type: 'select', id: 'question-lookup', selected: true }]),
    );
  });
  check(edges().find((edge) => edge.id === 'question-lookup')?.selected, true, '选中已有连线');
  updateCanvas('删除选中的连线', () => {
    canvas.props.onEdgesChange?.(new EdgeChangeset([{ type: 'remove', id: 'question-lookup' }]));
  });
  check(edges(), [], '按删除键后收到移除选中连线的变更');
});

test('连线时保留已有边并且只添加一条同向连线', () => {
  render(<App />);
  updateCanvas('连续连接两条不同的边，再重复连接第二条', () => {
    connectToApproval('lookup');
    connectToApproval('question');
    connectToApproval('question');
  });

  check(
    edgeEndpoints(),
    [
      ['lookup', 'approval'],
      ['question', 'approval'],
      ['question', 'lookup'],
    ],
    '查阅制度和提出问题分别接到确认通知，随后重复第二条连接',
  );
});

test('平移和缩放后把三个视口字段一起写回', async () => {
  render(<App />);
  await waitFor(() => check(canvas.initialized, true, '等待画布实例就绪'));
  clickButton('放大');
  check(canvas.props.viewport?.zoom, 1.2, '使用画布原生的放大按钮');
  changeViewport({ x: -60, y: 32, zoom: 1.4 });
  check(canvas.props.viewport, { x: -60, y: 32, zoom: 1.4 }, '接收第一个视口');
  changeViewport({ x: 80, y: -45, zoom: 0.9 });
  check(canvas.props.viewport, { x: 80, y: -45, zoom: 0.9 }, '反向平移并再次缩放');
});

test('在有偏移且已缩放的画布上按点击位置放置备注', async () => {
  render(<App />);
  await waitFor(() => check(canvas.initialized, true, '等待画布实例就绪'));
  changeViewport({ x: 40, y: -20, zoom: 2 });
  const previousIds = new Set(nodes().map((node) => node.id));
  clickButton('添加备注');
  clickBlank(340, 200, '新增一张备注，左上角落在点击点。');

  const added = nodes().filter((node) => !previousIds.has(node.id));
  check(
    added.map((node) => node.position),
    [{ x: 60, y: 50 }],
    '画布左上角在 (180, 120)，点击客户区坐标 (340, 200) 后新增一张备注',
  );
});

test('只在放置模式中添加备注并给每个备注独立 ID', async () => {
  render(<App />);
  await waitFor(() => check(canvas.initialized, true, '等待画布实例就绪'));
  clickBlank(360, 210, '保持原有节点列表。');
  check(nodes().length, 3, '普通点击空白处');

  clickButton('添加备注');
  clickBlank(360, 210, '新增一张备注并退出放置模式。');
  clickBlank(400, 260, '放置完成后再次点击，节点列表保持不变。');
  check(nodes().length, 4, '放置一次后再点击空白处');

  clickButton('添加备注');
  clickButton('放在画布中央');
  check(nodes().length, 5, '用按钮完成第二次放置');
  check(new Set(nodes().map((node) => node.id)).size, 5, '同一图里的每个节点都应有唯一 ID');
});

test('恢复时同时还原节点、边和保存时的视口', async () => {
  render(<App />);
  await waitFor(() => check(canvas.initialized, true, '等待画布实例就绪'));
  updateCanvas('保存前移动节点并添加连线', () => {
    dragQuestion(70, 90);
    connectToApproval('lookup');
  });
  changeViewport({ x: 25, y: -15, zoom: 1.3 });
  const savedEdges = edgeEndpoints();
  const retainedEdges = edgeEndpoints(edges().filter((edge) => edge.id !== 'question-lookup'));
  check(
    savedEdges,
    [
      ['lookup', 'approval'],
      ['question', 'lookup'],
    ],
    '保存前确认初始连线和新增连线都在图中',
  );
  check(retainedEdges.length, 1, '保存时的两条连线中有一条是待移除的初始连线');
  clickButton('保存快照');

  updateCanvas('保存后移动节点并移除初始连线', () => {
    dragQuestion(310, 110);
    canvas.props.onEdgesChange?.(new EdgeChangeset([{ type: 'remove', id: 'question-lookup' }]));
  });
  check(
    nodes().find((node) => node.id === 'question')?.position,
    { x: 310, y: 110 },
    '恢复前确认节点已经移到新位置',
  );
  check(edgeEndpoints(), retainedEdges, '恢复前确认初始连线已经移除');
  const changedViewport = { x: 140, y: -30, zoom: 0.8 };
  changeViewport(changedViewport);
  check(canvas.props.viewport, changedViewport, '恢复前确认画布已经平移和缩放');
  clickButton('添加备注');
  clickBlank(330, 280, '在恢复快照前新增一张备注。');
  check(nodes().length, 4, '恢复前确认保存后新增的备注已经出现');
  clickButton('恢复快照');

  check(nodes().length, 3, '恢复后检查快照之外的备注是否被移除');
  check(
    nodes().find((node) => node.id === 'question')?.position,
    { x: 70, y: 90 },
    '恢复保存时的节点位置',
  );
  check(edgeEndpoints(), savedEdges, '恢复保存时的连线');
  check(canvas.props.viewport, { x: 25, y: -15, zoom: 1.3 }, '恢复保存时的视口');
  const layer = document.querySelector<HTMLElement>('.react-flow__viewport');
  check(layer?.style.transform.includes('scale(1.3)'), true, '实际画布恢复保存时的缩放');
});
