// 对照：JavaScript 的 using 声明，离开块时调用 [Symbol.dispose]()。
// 运行：node examples/using.mjs

// region using
function connection() {
  console.log('  打开连接');
  return {
    query() {
      throw new Error('查询失败');
    },
    [Symbol.dispose]() {
      console.log('  [Symbol.dispose]：关闭连接');
    },
  };
}

try {
  using conn = connection();
  conn.query();
} catch (error) {
  console.log(`  块外面接到 ${error.message}`);
}
// endregion using
