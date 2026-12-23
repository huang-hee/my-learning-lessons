// 和 HeapOom.java 对照：用 node --max-old-space-size=32 运行，进程会直接被终止
const kept = [];
try {
  while (true) kept.push(new Array(10_000).fill('消息'));
} catch (error) {
  console.log('捕获到了', error);
}
