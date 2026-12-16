// Transform 里报错的三种写法：回调传错、同步抛错、在 async 函数里抛错。
// 在课程目录 lessons/stage-2/2-4-buffer-stream 下运行：node examples/transform-errors.ts
import { Readable, Transform, Writable, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// 第三种写法会产生一个没人接住的拒绝；默认它会让进程退出，这里先接住、打印出来
process.on('unhandledRejection', (reason) => {
  console.log(`   没人接住的拒绝：${(reason as Error).message}`);
});

// region run
async function run(
  label: string,
  transform: (
    chunk: Buffer,
    encoding: BufferEncoding,
    callback: TransformCallback,
  ) => void | Promise<void>,
) {
  console.log(label); // 先打印标题：这种写法运行期间出现的「没人接住的拒绝」会排在它下面
  // 流只调用 transform，不看它的返回值：async 函数返回的 Promise 在这里被丢掉，和直接写进 Transform 一样
  const middle = new Transform({
    transform(chunk: Buffer, encoding, callback) {
      void transform(chunk, encoding, callback);
    },
  });
  const done = pipeline(
    Readable.from(['一行']),
    middle,
    new Writable({ write: (_c, _e, cb) => cb() }),
  );
  const result = await Promise.race([
    done.then(
      () => '正常结束',
      (error: Error) => `pipeline 拒绝：${error.message}`,
    ),
    new Promise<string>((resolve) => setTimeout(() => resolve('1 秒后 pipeline 还没有结束'), 1000)),
  ]);
  console.log(`   ${result}`);
}
// endregion run

// region three-ways
await run('① 回调传错', (_chunk, _encoding, callback) => {
  callback(new Error('解析失败'));
});
await run('② 同步抛错', () => {
  throw new Error('解析失败');
});
await run('③ async 函数里抛错', async () => {
  await Promise.resolve();
  throw new Error('解析失败');
});
// endregion three-ways
process.exit(0);
