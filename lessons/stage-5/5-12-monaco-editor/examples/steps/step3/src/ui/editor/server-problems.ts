import type { Problem } from '../editor-types.ts';
import type { Model, Placed } from './json-tree.ts';

// #region server
/** 第四步：服务端返回的问题说的是提交时那份内容 */
export function trackServerProblems(model: Model) {
  void model;
  return {
    /** 现在还成立的问题 */
    list: (): readonly Placed[] => [],

    /** 内容变化之后调用：更新位置，去掉已经改过的 */
    follow() {},

    /** 换成新返回的一批 */
    report(problems: readonly Problem[]): Promise<void> {
      void problems;
      return Promise.resolve();
    },
  };
}
// #endregion server
