// 第 11 题：联合与 never 进入条件类型。

// region question
type IsTool<T> = T extends `tool.${string}` ? true : false;

export type A = IsTool<'tool.requested' | 'run.started'>;
export type B = IsTool<never>;
// endregion question
