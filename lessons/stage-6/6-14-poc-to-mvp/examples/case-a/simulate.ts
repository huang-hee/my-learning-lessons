// 同一个产品重复验证 100 轮，每轮抽 20 件，看结果会晃动多少

// #region simulate
/** 固定种子的随机数，每次运行得到同样的结果 */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

/** 返回每一轮里有几件可用 */
function rounds(trueRate: number, total: number, times: number): number[] {
  const random = randomFrom(614);
  return Array.from({ length: times }, () => {
    let usable = 0;
    for (let item = 0; item < total; item += 1) if (random() < trueRate) usable += 1;
    return usable;
  });
}
// #endregion simulate

for (const trueRate of [0.8, 0.9]) {
  const results = rounds(trueRate, 20, 100);
  console.log(`真实可用率 ${trueRate * 100}%，每轮 20 件，做 100 轮`);
  for (let usable = Math.min(...results); usable <= Math.max(...results); usable += 1) {
    const times = results.filter((result) => result === usable).length;
    const mark = usable >= 18 ? ' ← 过线' : '';
    console.log(`  ${usable}/20  ${'▇'.repeat(times)} ${times} 轮${mark}`);
  }
  console.log(`  达到 18/20 的有 ${results.filter((usable) => usable >= 18).length} 轮\n`);
}
