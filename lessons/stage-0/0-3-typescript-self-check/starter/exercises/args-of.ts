// 练习 3：只写类型。取出「只有一个参数的函数」的参数类型。

// region starter
/** ArgsOf<(args: { city: string }) => Promise<string>> 是 { city: string }；不是函数时是 never */
// 起始版本还没取出参数：不管传入什么都得到 unknown
export type ArgsOf<F> = F extends unknown ? unknown : never;
// endregion starter
