import { setTimeout as sleep } from 'node:timers/promises';

// #region 少了 await
async function run(operation) {
  console.log('占用名额');
  try {
    return operation(); // 少了 await，finally 立刻执行
  } finally {
    console.log('归还名额');
  }
}
// #endregion 少了 await

await run(async () => {
  await sleep(50);
  console.log('上游答复，操作结束');
});
