// 练习 3：只写类型。取出「只有一个参数的函数」的参数类型。

// region solution
/** ArgsOf<(args: { city: string }) => Promise<string>> 是 { city: string }；不是函数时是 never */
export type ArgsOf<F> = F extends (args: infer A) => unknown ? A : never;
// endregion solution
