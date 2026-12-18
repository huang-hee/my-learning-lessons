import { move, nextId, type Point, type Workflow } from './workflow.ts';

// #region duplicate
export function duplicate(graph: Workflow, selection: ReadonlySet<string>): Workflow {
  const selected = graph.nodes.filter((node) => selection.has(node.id));
  if (selected.length === 0) return graph;

  const nodeIds = new Set(graph.nodes.map((node) => node.id));
  const edgeIds = new Set(graph.edges.map((edge) => edge.id));
  const mapping = new Map(selected.map((node) => [node.id, nextId(nodeIds, 'step')]));
  const existingBottom = Math.max(...graph.nodes.map((node) => node.position.y));
  const selectionTop = Math.min(...selected.map((node) => node.position.y));
  const offsetY = existingBottom - selectionTop + 100;
  const copiedNodes = selected.map((node) => ({
    ...node,
    id: mapping.get(node.id)!,
    position: { x: node.position.x + 32, y: node.position.y + offsetY },
  }));

  const copiedEdges = graph.edges.flatMap((edge) => {
    const source = mapping.get(edge.source);
    const target = mapping.get(edge.target);
    if (!source || !target) return [];
    return [{ ...edge, id: nextId(edgeIds, 'link'), source, target }];
  });
  return { nodes: [...graph.nodes, ...copiedNodes], edges: [...graph.edges, ...copiedEdges] };
}
// #endregion duplicate

// #region layers
function getLayers(graph: Workflow): Map<string, number> {
  const predecessors = new Map(graph.nodes.map((node) => [node.id, 0]));
  const successors = new Map(graph.nodes.map((node) => [node.id, [] as string[]]));
  for (const edge of graph.edges) {
    predecessors.set(edge.target, predecessors.get(edge.target)! + 1);
    successors.get(edge.source)!.push(edge.target);
  }
  const ready = graph.nodes
    .filter((node) => predecessors.get(node.id) === 0)
    .map((node) => node.id);
  const layers = new Map(ready.map((id) => [id, 0]));

  for (const id of ready) {
    for (const target of successors.get(id)!) {
      layers.set(target, Math.max(layers.get(target) ?? 0, layers.get(id)! + 1));
      const remaining = predecessors.get(target)! - 1;
      predecessors.set(target, remaining);
      if (remaining === 0) ready.push(target);
    }
  }
  return layers;
}
// #endregion layers

// #region layout
export function layout(graph: Workflow): Workflow {
  const layers = getLayers(graph);
  const rows = new Map<number, number>();
  const positions = new Map<string, Point>();
  for (const node of graph.nodes) {
    const column = layers.get(node.id)!;
    const row = rows.get(column) ?? 0;
    positions.set(node.id, { x: column * 250, y: row * 132 });
    rows.set(column, row + 1);
  }
  return move(graph, positions);
}
// #endregion layout
