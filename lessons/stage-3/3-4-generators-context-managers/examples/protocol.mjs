// 对照：JavaScript 的迭代器协议，next() 返回 { value, done }。
// 运行：node examples/protocol.mjs

// region manual
function* countdown(n) {
  while (n > 0) {
    yield n;
    n -= 1;
  }
  return '发射';
}

const steps = countdown(2);
console.log(steps.next());
console.log(steps.next());
console.log(steps.next());
console.log([...countdown(2)]);
// endregion manual
