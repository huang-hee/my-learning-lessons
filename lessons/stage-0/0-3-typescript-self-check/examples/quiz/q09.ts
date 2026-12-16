// 第 9 题：条件类型遇到联合。

// region question
type ToArray<T> = T extends unknown ? T[] : never;
type ToArrayWhole<T> = [T] extends [unknown] ? T[] : never;

export type A = ToArray<string | number>;
export type B = ToArrayWhole<string | number>;
// endregion question
