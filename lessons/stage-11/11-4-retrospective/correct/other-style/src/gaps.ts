import { checkRef, parseRef } from './evidence.ts';
import type { Catalog, NextStep, Product, Role, Row } from './types.ts';

export function buildTable(
  role: Role,
  products: readonly Product[],
  steps: readonly NextStep[],
  catalog: Catalog,
): Row[] {
  const groups: [Row[], Row[], Row[]] = [[], [], []];
  for (const ability of role.abilities) {
    const names: string[] = [];
    for (const { name, ref, shows } of products) {
      const kind = parseRef(ref)?.kind;
      if (kind === undefined || kind === 'lesson' || checkRef(ref, catalog) !== null) continue;
      if (shows.includes(ability.id)) names.push(name);
    }
    const stepId = steps.find((step) => step.closes === ability.id)?.id ?? null;
    const row = { ability, products: names, gap: names.length === 0, stepId };
    groups[row.gap ? (ability.must ? 0 : 1) : 2].push(row);
  }
  return groups.flat();
}
