export const steps = {
  policy: {
    label: '读取制度',
    input: null,
    output: 'citation',
    detail: 'travel · expense-policy · 第 2 版',
  },
  region: { label: '核对地区', input: 'citation', output: 'citation', detail: '保留适用条款' },
  amount: {
    label: '核对金额',
    input: 'citation',
    output: 'decision',
    detail: '每晚住宿报销上限 ¥650',
  },
  draft: { label: '起草通知', input: 'decision', output: null, detail: '生成待确认草稿' },
} as const;

export type StepKind = keyof typeof steps;
export type Point = Readonly<{ x: number; y: number }>;
export type Step = Readonly<{ id: string; kind: StepKind; position: Point }>;
export type Link = Readonly<{
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
}>;
export type Workflow = Readonly<{ nodes: readonly Step[]; edges: readonly Link[] }>;

export const initial: Workflow = {
  nodes: [
    { id: 'policy', kind: 'policy', position: { x: 0, y: 72 } },
    { id: 'region', kind: 'region', position: { x: 254, y: 26 } },
    { id: 'amount', kind: 'amount', position: { x: 508, y: 102 } },
    { id: 'draft', kind: 'draft', position: { x: 762, y: 52 } },
  ],
  edges: [
    {
      id: 'read',
      source: 'policy',
      sourceHandle: 'citation',
      target: 'region',
      targetHandle: 'citation',
    },
    {
      id: 'check',
      source: 'region',
      sourceHandle: 'citation',
      target: 'amount',
      targetHandle: 'citation',
    },
    {
      id: 'draft-link',
      source: 'amount',
      sourceHandle: 'decision',
      target: 'draft',
      targetHandle: 'decision',
    },
  ],
};

export function nextId(used: Set<string>, prefix: string): string {
  let sequence = 1;
  while (used.has(`${prefix}-${sequence}`)) sequence++;
  const id = `${prefix}-${sequence}`;
  used.add(id);
  return id;
}

export function checkLink(graph: Workflow, edge: Omit<Link, 'id'>): string | undefined {
  const source = graph.nodes.find((node) => node.id === edge.source);
  const target = graph.nodes.find((node) => node.id === edge.target);
  if (!source || !target) return '连线引用了不存在的节点。';
  if (source === target) return '节点不能连接自身。';
  if (
    steps[source.kind].output !== edge.sourceHandle ||
    steps[target.kind].input !== edge.targetHandle ||
    edge.sourceHandle !== edge.targetHandle
  )
    return '请选择匹配的输入和输出端口。';
  if (
    graph.edges.some(
      (old) =>
        old.source === edge.source &&
        old.target === edge.target &&
        old.sourceHandle === edge.sourceHandle &&
        old.targetHandle === edge.targetHandle,
    )
  ) {
    return '这两个端口已经有连线。';
  }

  const pending = [edge.target];
  const visited = new Set<string>();
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (id === edge.source) return '这条连线会形成环。';
    if (visited.has(id)) continue;
    visited.add(id);
    for (const link of graph.edges) {
      if (link.source === id) pending.push(link.target);
    }
  }
}

export function move(graph: Workflow, positions: ReadonlyMap<string, Point>): Workflow {
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    const position = positions.get(node.id);
    if (!position || (node.position.x === position.x && node.position.y === position.y))
      return node;
    changed = true;
    return { ...node, position: { ...position } };
  });
  return changed ? { ...graph, nodes } : graph;
}

export function samePositions(a: Workflow, b: Workflow): boolean {
  return (
    a.nodes.every((node, index) => {
      const position = b.nodes[index]?.position;
      return node.position.x === position?.x && node.position.y === position.y;
    }) && a.nodes.length === b.nodes.length
  );
}
