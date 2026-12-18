// 默认参数在每次调用时求值。运行：node examples/default_args.mjs

// region call
function remember(item, seen = []) {
  seen.push(item);
  return seen;
}

const first = remember('a');
const second = remember('b');
console.log('第一次：', first);
console.log('第二次：', second);
console.log('是同一个数组：', first === second);
// endregion call
