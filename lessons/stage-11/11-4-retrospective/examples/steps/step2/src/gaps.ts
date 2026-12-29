import type { Catalog, NextStep, Product, Role, Row } from './types.ts';

/** 第 3 步：先列必须有的缺口，再列加分的缺口，最后是已经有产物的 */
export function buildTable(
  role: Role,
  products: readonly Product[],
  steps: readonly NextStep[],
  catalog: Catalog,
): Row[] {
  void role;
  void products;
  void steps;
  void catalog;
  return [];
}
