// 数组件重新渲染的次数：冒充 React DevTools 接收每次提交，遍历这次提交里真正渲染过的组件。
// 不改页面代码，开发构建和生产构建都能用。判断方法和 DevTools 一样，看 fiber 的 PerformedWork 标记。

/** 一段操作里提交了几次，每个节点、侧栏各重新渲染或重新挂载了几次 */
export type RenderReport = {
  commits: number;
  /** 节点 id → 节点组件重新渲染的次数 */
  nodes: Record<string, number>;
  /** 节点 id → 节点组件重新挂载的次数（组件类型换了，或节点被移除又加回来） */
  mounts: Record<string, number>;
  /** 右侧栏自己重新渲染的次数 */
  aside: number;
};

type Fiber = {
  tag: number;
  flags: number;
  type: unknown;
  child: Fiber | null;
  sibling: Fiber | null;
  return: Fiber | null;
  alternate: Fiber | null;
  memoizedProps: Record<string, unknown> | null;
  stateNode: unknown;
};

/** 画布内部的两个队列。useReactFlow() 的 addEdges、updateNode 等都是往里面放一个函数 */
type Queue = { push(update: (items: { id: string }[]) => { id: string }[]): void };
type Queues = { nodeQueue: Queue; edgeQueue: Queue };

declare global {
  var __renders: { start(): void; stop(): RenderReport; queues(): Queues };
}

/** 在页面脚本之前运行。只能引用函数自己里面的东西 */
export function installRenderCounter() {
  const PERFORMED_WORK = 1;
  const HOST = 5;
  // 函数组件、forwardRef、memo、简单 memo
  const COMPONENTS = [0, 11, 14, 15];
  let report: RenderReport | undefined;
  let latest: { current: Fiber } | undefined;

  function add(counts: Record<string, number>, id: string) {
    counts[id] = (counts[id] ?? 0) + 1;
  }

  /** 这个组件是不是直接写在画布节点里的那一个，是就返回节点 id */
  function nodeOf(fiber: Fiber): string | undefined {
    for (let parent = fiber.return; parent; parent = parent.return) {
      if (parent.tag === HOST) {
        const className = parent.memoizedProps?.['className'];
        return typeof className === 'string' && className.split(' ').includes('react-flow__node')
          ? String(parent.memoizedProps!['data-id'])
          : undefined;
      }
      if (COMPONENTS.includes(parent.tag)) return undefined;
    }
    return undefined;
  }

  function visit(next: Fiber, before: Fiber | null) {
    const isComponent = COMPONENTS.includes(next.tag);
    if (isComponent && (before === null || next.flags & PERFORMED_WORK)) {
      const id = nodeOf(next);
      if (id !== undefined) add(before === null ? report!.mounts : report!.nodes, id);
    }
    if (
      next.tag === HOST &&
      next.type === 'aside' &&
      before !== null &&
      next.memoizedProps !== before.memoizedProps
    )
      report!.aside++;
    // 子树整个跳过时，新旧两棵树共用同一个 fiber
    if (before !== null && next.child === before.child) return;
    for (let child = next.child; child; child = child.sibling) {
      visit(child, before === null ? null : child.alternate);
    }
  }

  Object.defineProperty(globalThis, '__REACT_DEVTOOLS_GLOBAL_HOOK__', {
    value: {
      supportsFiber: true,
      renderers: new Map(),
      checkDCE() {},
      inject: () => 1,
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      onCommitFiberRoot(_id: number, root: { current: Fiber }) {
        latest = root;
        if (!report) return;
        report.commits++;
        if (root.current.alternate) visit(root.current, root.current.alternate);
      },
    },
  });
  globalThis.__renders = {
    start() {
      report = { commits: 0, nodes: {}, mounts: {}, aside: 0 };
    },
    stop() {
      const result = report ?? { commits: 0, nodes: {}, mounts: {}, aside: 0 };
      report = undefined;
      return result;
    },
    queues() {
      const pending = latest ? [latest.current] : [];
      for (let fiber = pending.pop(); fiber; fiber = pending.pop()) {
        const value = fiber.memoizedProps?.['value'] as Partial<Queues> | null | undefined;
        if (value?.nodeQueue && value.edgeQueue) return value as Queues;
        if (fiber.sibling) pending.push(fiber.sibling);
        if (fiber.child) pending.push(fiber.child);
      }
      throw new Error('页面里没有找到 React Flow 画布');
    },
  };
}
