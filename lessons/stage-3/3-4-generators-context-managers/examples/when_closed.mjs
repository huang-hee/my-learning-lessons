// 对照：JavaScript 的 for...of 中途 break 时调用迭代器的 return()，生成器的 finally 立即执行。
// 运行：node examples/when_closed.mjs

// region break
function* numbered(name) {
  console.log(`  ${name}：打开`);
  try {
    yield* [1, 2, 3];
  } finally {
    console.log(`  ${name}：关闭`);
  }
}

const gen = numbered('A');
for (const n of gen) {
  if (n === 1) break;
}
console.log('  for 循环结束了');
// endregion break
