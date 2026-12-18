// 对照：JavaScript 的 for...of 里用 let / const，每一轮都是一个新的绑定。
// 运行：node examples/late_binding.mjs

// region let
const handlers = [];
for (const name of ['搜索', '计算', '记笔记']) {
  handlers.push(() => `调用工具：${name}`);
}
console.log(handlers.map((handler) => handler()));
// endregion let

// region var
const legacy = [];
for (var tool of ['搜索', '计算', '记笔记']) {
  legacy.push(() => `调用工具：${tool}`);
}
console.log(legacy.map((handler) => handler()));
// endregion var
