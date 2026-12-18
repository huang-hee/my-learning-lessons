// 和 numbers.py 对照。运行：node examples/numbers.mjs

// region all
console.log('7 / 2 =', 7 / 2, '  6 / 2 =', 6 / 2);
console.log(
  'Math.floor(-7 / 2) =',
  Math.floor(-7 / 2),
  '  Math.trunc(-7 / 2) =',
  Math.trunc(-7 / 2),
);
console.log('-7 % 3 =', -7 % 3);
console.log('Math.round：', [0.5, 1.5, 2.5, 12.5, 13.5].map(Math.round));
console.log('2 ** 64 =', 2 ** 64, '  2n ** 64n =', 2n ** 64n);
console.log('10 ** 17 + 1 =', 10 ** 17 + 1);
console.log('1 / 0 =', 1 / 0);
// endregion all

// region progress
for (const [done, total] of [
  [23, 40],
  [29, 200],
  [1, 201],
]) {
  const divideFirst = (done / total) * 100;
  const multiplyFirst = (done * 100) / total;
  console.log(`${done}/${total} 先除：${divideFirst} → ${Math.round(divideFirst)}`);
  console.log(`${done}/${total} 先乘：${multiplyFirst} → ${Math.round(multiplyFirst)}`);
}
// endregion progress
