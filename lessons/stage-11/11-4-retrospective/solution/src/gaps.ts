import { checkRef, parseRef } from './evidence.ts';
import type { Ability, Catalog, NextStep, Product, Role, Row } from './types.ts';

// region products
/** 能说明这项能力、又真的打得开的产物。课程编号不算产物 */
function shownBy(ability: Ability, products: readonly Product[], catalog: Catalog): string[] {
  return products
    .filter(
      ({ ref, shows }) =>
        shows.includes(ability.id) &&
        parseRef(ref)?.kind !== 'lesson' &&
        checkRef(ref, catalog) === null,
    )
    .map(({ name }) => name);
}
// endregion products

// region table
/** 先列必须有的缺口，再列加分的缺口，最后是已经有产物的 */
export function buildTable(
  role: Role,
  products: readonly Product[],
  steps: readonly NextStep[],
  catalog: Catalog,
): Row[] {
  const rows = role.abilities.map((ability): Row => {
    const names = shownBy(ability, products, catalog);
    const step = steps.find(({ closes }) => closes === ability.id);
    return { ability, products: names, gap: names.length === 0, stepId: step?.id ?? null };
  });
  const rank = ({ gap, ability }: Row): number => (gap ? (ability.must ? 0 : 1) : 2);
  return rows.sort((a, b) => rank(a) - rank(b));
}
// endregion table
