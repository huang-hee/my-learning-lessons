import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import type * as ImportModule from '../solution/src/importEdges.ts';
import type * as RulesModule from '../solution/src/rules.ts';
import {
  amountToNotice,
  initialEdges,
  initialNodes,
  kindLabels,
  noticeToRegion,
  policyToRegion,
  regionToAmount,
  toEdge,
} from '../solution/src/workflow.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;
const { validateConnection } = (await import(
  join(target, 'src', 'rules.ts')
)) as typeof RulesModule;
const { importEdges } = (await import(
  join(target, 'src', 'importEdges.ts')
)) as typeof ImportModule;

const valid = [policyToRegion, regionToAmount, amountToNotice];
const cyclic = [...valid, noticeToRegion];
const self = { ...regionToAmount, target: 'region' };
const mismatch = { ...policyToRegion, targetHandle: 'previous' };

function verify<T>(event: string, actual: T, expected: T) {
  expect(
    actual,
    `发生了什么：${event}\n期望什么：${JSON.stringify(expected)}\n实际是什么：${JSON.stringify(actual)}`,
  ).toEqual(expected);
}

function currentEdges() {
  return within(screen.getByLabelText('当前连线'))
    .queryAllByRole('listitem', { hidden: true })
    .map((item) => item.textContent);
}

function countEdges() {
  return currentEdges().length;
}

function validationResult(...args: Parameters<typeof validateConnection>) {
  try {
    return validateConnection(...args);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return `连线校验抛出异常，未返回判断结果（${detail}）`;
  }
}

function visibleText(element: Element): string {
  const { display, visibility, opacity } = getComputedStyle(element);
  if (
    display === 'none' ||
    visibility === 'hidden' ||
    visibility === 'collapse' ||
    opacity === '0'
  ) {
    return '';
  }
  return [...element.childNodes]
    .map((child) => {
      if (child instanceof Element) return visibleText(child);
      return child.nodeType === Node.TEXT_NODE ? child.textContent : '';
    })
    .join('');
}

function portCaption(handle: Element) {
  let scope = handle;
  for (
    let parent = handle.parentElement;
    parent?.closest('.react-flow__node');
    parent = parent.parentElement
  ) {
    if (parent.querySelectorAll('.react-flow__handle').length !== 1) break;
    scope = parent;
  }
  const labelIds = handle.getAttribute('aria-labelledby')?.trim().split(/\s+/) ?? [];
  const labels = labelIds.flatMap((id) => {
    const label = document.getElementById(id);
    return label ? [visibleText(label)] : [];
  });
  return [visibleText(scope), ...labels].filter(Boolean).join(' ');
}

// jsdom 没有盒布局。给 React Flow 提供尺寸和命中测试，连接仍通过真实画布事件。
class CanvasResizeObserver {
  #observed = new Set<Element>();

  #callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.#callback = callback;
  }

  observe(element: Element) {
    this.#observed.add(element);
    queueMicrotask(() => {
      if (this.#observed.has(element)) {
        this.#callback([{ target: element } as ResizeObserverEntry], this);
      }
    });
  }

  unobserve(element: Element) {
    this.#observed.delete(element);
  }

  disconnect() {
    this.#observed.clear();
  }
}

const pointTarget = vi.fn<() => Element | null>();
const savedElementFromPoint = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', CanvasResizeObserver);
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1;
    },
  );
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('react-flow__handle') ? 15 : 208;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('react-flow__handle') ? 15 : 140;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1000, 480),
  );
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: pointTarget });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  pointTarget.mockReset();
  if (savedElementFromPoint) {
    Object.defineProperty(document, 'elementFromPoint', savedElementFromPoint);
  } else {
    Reflect.deleteProperty(document, 'elementFromPoint');
  }
});

test('画布按名称和方向呈现各个节点端口', async () => {
  const { container } = render(<App />);
  const handles = [...container.querySelectorAll('.react-flow__handle')];
  const actual = handles.map((handle) => [
    handle.getAttribute('data-nodeid'),
    handle.getAttribute('data-handleid'),
    handle.classList.contains('source') ? 'source' : 'target',
    handle.getAttribute('data-handlepos'),
  ]);
  const expected = initialNodes.flatMap((node) =>
    node.data.ports.map((port) => [
      node.id,
      port.id,
      port.direction,
      port.direction === 'source' ? 'right' : 'left',
    ]),
  );
  const actualById = actual.map((handle) => handle.join('/')).sort();
  verify(
    '在真实画布上读取每个节点的连线端口',
    actualById,
    expected.map((handle) => handle.join('/')).sort(),
  );
  await waitFor(() => {
    const visibleNodes = [...container.querySelectorAll('.react-flow__node')].filter(
      (node) => getComputedStyle(node).visibility === 'visible',
    );
    verify('等待画布测量并显示节点后再查看端口名称', visibleNodes.length, initialNodes.length);
  });

  for (const node of initialNodes) {
    for (const port of node.data.ports) {
      const handle = handles.find(
        (candidate) =>
          candidate.getAttribute('data-nodeid') === node.id &&
          candidate.getAttribute('data-handleid') === port.id,
      )!;
      const caption = portCaption(handle);
      const kind = kindLabels[port.kind];
      const name = port.label === kind ? caption : caption.replaceAll(kind, '');
      verify(
        `检查「${node.data.title}」的 ${port.id} 端口能否显示名称「${port.label}」，端口附近文字为 ${JSON.stringify(caption)}`,
        name.includes(port.label),
        true,
      );
    }
  }
});

test('拒绝不存在的节点、缺失端口或反向端口', () => {
  for (const candidate of [
    { ...policyToRegion, source: 'missing' },
    { ...policyToRegion, targetHandle: null },
    { source: 'region', sourceHandle: 'citation', target: 'amount', targetHandle: 'citation' },
    { ...policyToRegion, targetHandle: 'decision' },
  ]) {
    verify(
      `尝试连接 ${JSON.stringify(candidate)}，应在读取端口时先确认节点存在，再检查端口身份与方向`,
      validationResult(candidate, initialNodes, []),
      'port',
    );
  }
});

test('只允许数据类型相同的输出和输入相连', () => {
  verify('把条款引用接到接收结论的输入端口', validationResult(mismatch, initialNodes, []), 'type');
  verify(
    '把条款引用接到接收条款的输入端口',
    validationResult(policyToRegion, initialNodes, []),
    null,
  );
});

test('按两端节点和端口判重', () => {
  verify(
    '同一个端口组合换一个边 ID 后再提交',
    validationResult(policyToRegion, initialNodes, [{ ...initialEdges[0]!, id: 'another-id' }]),
    'duplicate',
  );
  const [region, amount] = [initialNodes[1]!, initialNodes[2]!];
  const nodes = [
    {
      ...region,
      data: {
        ...region.data,
        ports: [
          ...region.data.ports,
          {
            id: 'alternate',
            label: '另一个结论',
            direction: 'source' as const,
            kind: 'decision' as const,
          },
        ],
      },
    },
    {
      ...amount,
      data: {
        ...amount.data,
        ports: [
          ...amount.data.ports,
          {
            id: 'comparison',
            label: '对照结论',
            direction: 'target' as const,
            kind: 'decision' as const,
          },
        ],
      },
    },
  ];
  const existing = [toEdge(regionToAmount)];
  for (const candidate of [
    { ...regionToAmount, sourceHandle: 'alternate' },
    { ...regionToAmount, targetHandle: 'comparison' },
  ]) {
    verify('同一对节点通过另一对兼容端口连接', validationResult(candidate, nodes, existing), null);
  }
});

test('拒绝方向和类型都正确的自环', () => {
  verify(
    '把核对地区的结论连回这个节点的上游结论端口',
    validationResult(self, initialNodes, []),
    'self',
  );
});

test('沿目标的下游查找源节点，拒绝间接成环', () => {
  verify(
    '地区和金额之间没有接通时，加入通知到地区的回边',
    validationResult(noticeToRegion, initialNodes, [toEdge(amountToNotice)]),
    null,
  );
  verify(
    '地区已通过金额到达通知时，加入通知到地区的回边',
    validationResult(noticeToRegion, initialNodes, valid.map(toEdge)),
    'cycle',
  );
});

test('画布拖线与连接面板都只提交合法连线', async () => {
  render(<App />);
  const edgeSelector = '.react-flow__edge';
  await waitFor(() =>
    verify('画布已经绘制起始连线', document.querySelectorAll(edgeSelector).length, 1),
  );

  function dragConnection(candidate: typeof policyToRegion) {
    const source = document.querySelector(
      `.react-flow__handle[data-nodeid="${candidate.source}"][data-handleid="${candidate.sourceHandle}"]`,
    );
    const target = document.querySelector(
      `.react-flow__handle[data-nodeid="${candidate.target}"][data-handleid="${candidate.targetHandle}"]`,
    );
    verify(
      `在画布上查找 ${JSON.stringify(candidate)} 对应的两端端口`,
      Boolean(source && target),
      true,
    );
    pointTarget.mockReturnValue(target);
    fireEvent.mouseDown(source!, { clientX: 100, clientY: 100, button: 0 });
    fireEvent.mouseMove(document, { clientX: 175, clientY: 100 });
    const preview = {
      hovered: target!.classList.contains('connectingto'),
      valid: target!.classList.contains('valid'),
    };
    fireEvent.mouseUp(document, { clientX: 175, clientY: 100 });
    return preview;
  }

  verify('悬停在不能接收条款的上游结论端口时', dragConnection(mismatch), {
    hovered: true,
    valid: false,
  });
  verify(
    '松手提交类型不兼容的连线',
    screen.getByRole('status').textContent,
    '输出与输入的数据类型不一致。',
  );
  verify('查看不兼容拖线后的连线数量', countEdges(), 1);
  verify('悬停在可以接收结论的端口时', dragConnection(regionToAmount), {
    hovered: true,
    valid: true,
  });
  verify('从地区结论拖到金额上游结论', countEdges(), 2);
  dragConnection(regionToAmount);
  verify('再次拖同一对端口', screen.getByRole('status').textContent, '这对端口已经连接。');
  verify('查看重复拖线后的连线数量', countEdges(), 2);
  const button = screen.getByRole('button', { name: '添加连线' });
  fireEvent.click(button);
  verify('用连接面板提交相同端点', screen.getByRole('status').textContent, '这对端口已经连接。');
  verify('查看两种操作后的连线数量', countEdges(), 2);

  fireEvent.change(screen.getByLabelText('输出端口'), { target: { value: 'amount:decision' } });
  fireEvent.change(screen.getByLabelText('输入端口'), { target: { value: 'notice:result' } });
  act(() => {
    fireEvent.click(button);
    fireEvent.click(button);
  });
  verify(
    '连接面板在同一批更新中提交两次新的连线',
    screen.getByRole('status').textContent,
    '这对端口已经连接。',
  );
  verify('连续提交只添加一条新连线', countEdges(), 3);
});

test('导入先读取完整端口字段，再逐条检查候选图', () => {
  for (const value of [
    '{',
    '{}',
    '[null]',
    '[{"source":"policy"}]',
    JSON.stringify([policyToRegion, policyToRegion]),
    JSON.stringify([mismatch]),
    JSON.stringify([self]),
    JSON.stringify(cyclic),
  ]) {
    const result = importEdges(value, initialNodes);
    verify(`导入内容 ${value}，应用返回 ${JSON.stringify(result)}`, result.ok, false);
  }
  for (const field of ['source', 'sourceHandle', 'target', 'targetHandle'] as const) {
    const badEntry = { ...policyToRegion, [field]: null };
    const result = importEdges(JSON.stringify([regionToAmount, badEntry]), initialNodes);
    verify(
      `导入第 2 条连线时发现 ${field} 是 null，应用返回 ${JSON.stringify(result)}`,
      !result.ok && /第\s*2\s*条/.test(result.message),
      true,
    );
  }
  const result = importEdges(JSON.stringify(valid), initialNodes);
  verify(
    '导入一条合法的链并保留边的端口字段',
    result.ok
      ? result.edges.map(({ source, sourceHandle, target, targetHandle }) => ({
          source,
          sourceHandle,
          target,
          targetHandle,
        }))
      : result.message,
    valid,
  );
});

test('合法导入替换整批连线，坏批次保留当前画布', () => {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: '填入合法样例' }));
  const submit = screen.getByRole('button', { name: '校验并替换连线' });
  const jsonInput = screen.getByLabelText('连线 JSON');
  fireEvent.click(submit);
  const beforeImport = currentEdges().sort();
  verify('提交合法样例', beforeImport.length, 3);
  fireEvent.change(jsonInput, {
    target: { value: JSON.stringify([regionToAmount, regionToAmount]) },
  });
  fireEvent.click(submit);
  verify(
    '再次导入时第 2 条是重复连线',
    screen.getByRole('status').textContent,
    '导入失败。\n第 2 条连线。这对端口已经连接。',
  );
  verify('对比导入失败前后每条边的端点', currentEdges().sort(), beforeImport);

  fireEvent.change(jsonInput, { target: { value: '[]' } });
  fireEvent.click(submit);
  verify('从非空画布导入空数组', screen.getByRole('status').textContent, '已导入 0 条连线。');
  verify('导入空数组后查看画布连线', currentEdges(), []);
});
