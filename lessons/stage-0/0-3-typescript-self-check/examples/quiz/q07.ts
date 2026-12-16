// 第 7 题：满足约束的值，为什么不能当作 T 返回。

// region question
interface RetryOptions {
  retries: number;
}

export function defaults<T extends RetryOptions>(): T {
  return { retries: 3 }; // ①
}
// endregion question
