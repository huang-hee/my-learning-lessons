// 对照：JavaScript 用一个对象参数模拟具名参数，名字拼错时不报错。
// 运行：node examples/params.mjs

// region typo
function rename(sessionId, { title } = {}) {
  return `${sessionId} 改名为 ${title}`;
}

console.log(rename('s1', { titel: '周报' }));
// endregion typo
