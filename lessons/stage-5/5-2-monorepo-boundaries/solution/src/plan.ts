// region plan
export function planBuild(graph: ReadonlyMap<string, readonly string[]>): string[] {
  const pending = new Set<string>();
  const done = new Set<string>();

  function visit(name: string): void {
    if (done.has(name)) return;
    if (pending.has(name)) throw new Error(`循环依赖：${[...pending, name].join(' → ')}`);

    const dependencies = graph.get(name);
    if (!dependencies) throw new Error(`找不到依赖包 ${name}`);

    pending.add(name);
    for (const dependency of dependencies) visit(dependency);
    pending.delete(name);
    done.add(name);
  }

  for (const name of graph.keys()) visit(name);
  return [...done];
}
// endregion plan
