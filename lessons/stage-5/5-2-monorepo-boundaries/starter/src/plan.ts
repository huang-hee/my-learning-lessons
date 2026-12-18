export function planBuild(graph: ReadonlyMap<string, readonly string[]>): string[] {
  return [...graph.keys()];
}
