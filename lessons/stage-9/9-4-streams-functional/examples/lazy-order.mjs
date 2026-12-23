// 和 LazyOrder.java 对照：数组方法做完一步再做下一步
const times = [50, 300, 200, 400];
const isLong = (ms) => {
  console.log('  filter', ms);
  return ms > 100;
};
const label = (ms) => {
  console.log('  map', ms);
  return `${ms}ms`;
};

// region array
console.log('数组方法');
console.log('结果：', times.filter(isLong).map(label)[0]);
// endregion array

// region iterator
console.log('迭代器方法');
const lazy = times.values().filter(isLong).map(label);
console.log('结果：', lazy.next().value);
// endregion iterator
