// 预测 snippets.ts 里 3 段代码的输出：按打印的先后，把每次 log 的内容依次写进数组。
// 判题会真的运行这 3 段代码，逐项对比。

// region predictions
export const predictions: Record<'snippet1' | 'snippet2' | 'snippet3', string[]> = {
  snippet1: ['A', 'B', 'N', 'P', 'I', 'T'],
  snippet2: ['I1', 'N', 'P', 'I2', 'T'],
  snippet3: ['A', 'B', 'N1', 'P1', 'P2', 'N2', 'I'],
};
// endregion predictions
