import type { Problem } from '../editor-types.ts';
import type { Model, Placed } from './json-tree.ts';

// #region pointer
// #endregion pointer

// #region place
/** 给每个问题找到要画波浪线的范围 */
export function placeProblems(model: Model, problems: readonly Problem[]): Promise<Placed[]> {
  void model;
  void problems;
  // 第三步：模板的问题自带起止位置；JSON 的问题要用语法树把字段路径换成位置
  return Promise.resolve([]);
}
// #endregion place
