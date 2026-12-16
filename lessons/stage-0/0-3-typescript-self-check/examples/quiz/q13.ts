// 第 13 题：模板字面量里 infer 在哪个点切开。

// region question
type Split<T> = T extends `${infer Head}.${infer Rest}` ? [Head, Rest] : [T];

export type A = Split<'run.step.started'>;
// endregion question
