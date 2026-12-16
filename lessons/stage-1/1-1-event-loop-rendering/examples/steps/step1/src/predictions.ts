// 预测 snippets.ts 里 4 段代码的输出：按打印的先后，把每次 log 的内容依次写进数组。
// 判题会真的运行这 4 段代码，逐项对比。

// region predictions
export const predictions: Record<'snippet1' | 'snippet2' | 'snippet3' | 'snippet4', string[]> = {
  snippet1: ['A', 'E', 'C', 'D', 'B'],
  snippet2: ['A', 'B', 'D', 'C', 'E', 'F'],
  snippet3: ['S', 'M1', 'M2', 'T1', 'M3', 'T2'],
  snippet4: ['微任务让出 1', '微任务让出 2', '定时器', '定时器让出 1', '定时器让出 2'],
};
// endregion predictions
