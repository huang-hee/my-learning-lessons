import type { Catalog, Problem } from './types.ts';

/** 第 2 步：检查一份复盘计划，返回全部问题。value 可能是任何东西，不抛错 */
export function checkPlan(value: unknown, catalog: Catalog): Problem[] {
  void value;
  void catalog;
  return [{ path: 'plan', message: '第 2 步的 checkPlan 还没有写' }];
}
