// .pipe() 和 pipeline 出错时的差别：谁被关闭了、错误到了哪里。
// 在课程目录 lessons/stage-2/2-4-buffer-stream 下运行：node examples/pipe-vs-pipeline.ts
import { PassThrough, Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';

// region streams
/** 三段：源送出两片后出错（或者一直送），中间一段原样转发，目标可以设成第一次写就失败 */
function makeStreams(where: 'source' | 'target') {
  const source = new Readable({
    read() {
      if (where === 'source' && this.readableLength === 0) {
        this.push('第一片');
        this.destroy(new Error('源出错'));
      } else {
        this.push('一片');
      }
    },
  });
  const middle = new PassThrough();
  const target = new Writable({
    write(_chunk, _encoding, callback) {
      callback(where === 'target' ? new Error('目标出错') : undefined);
    },
  });
  // 只为了让示例不因为没人处理的 error 事件而退出
  for (const stream of [source, middle, target]) stream.on('error', () => {});
  return { source, middle, target };
}
// endregion streams

function states({ source, middle, target }: ReturnType<typeof makeStreams>): string {
  const show = (stream: { destroyed: boolean }) => (stream.destroyed ? '关闭' : '开着');
  return `源${show(source)}，中间${show(middle)}，目标${show(target)}`;
}

for (const where of ['source', 'target'] as const) {
  const label = where === 'source' ? '源出错' : '目标出错';
  // region pipe
  const piped = makeStreams(where);
  piped.source.pipe(piped.middle).pipe(piped.target);
  // endregion pipe
  await sleep(50);
  console.log(`${label}，用 .pipe()：    ${states(piped)}`);
  piped.source.destroy();
  piped.middle.destroy();
  piped.target.destroy();

  // region pipeline
  const streams = makeStreams(where);
  const error = await pipeline(streams.source, streams.middle, streams.target).then(
    () => '没有出错',
    (reason: Error) => reason.message,
  );
  // endregion pipeline
  console.log(`${label}，用 pipeline：   ${states(streams)}；Promise 拒绝：${error}`);
}
