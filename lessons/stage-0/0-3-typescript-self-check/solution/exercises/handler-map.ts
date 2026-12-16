// 练习 4：只写类型。把事件联合变成「事件名 → 处理函数」的对象类型。

// region solution
/** 每个键是一种事件的 type，值是只处理这种事件的回调；每个键都可以不写 */
export type HandlerMap<E extends { type: string }> = {
  [Ev in E as Ev['type']]?: (event: Ev) => void;
};
// endregion solution
