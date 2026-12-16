// 第 10 题：用 infer 取出异步函数的结果类型。

// region question
interface Tools {
  calculator: (args: { expression: string }) => Promise<{ value: number }>;
  save_note: (args: { text: string }) => { id: string };
}

type ResultOf<F> = F extends (...args: never[]) => Promise<infer R> ? R : never;

export type A = ResultOf<Tools['calculator']>;
export type B = ResultOf<Tools['save_note']>;
// endregion question
