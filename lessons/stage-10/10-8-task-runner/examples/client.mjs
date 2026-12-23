// 提交一个任务，再跟着事件流看它执行完。
// 先在另一个终端启动服务：go run ./cmd/runner
const base = process.env.RUNNER_URL ?? 'http://127.0.0.1:9914';

// region submit
const created = await fetch(`${base}/v1/jobs`, {
  method: 'POST',
  body: JSON.stringify({ title: '整理差旅制度', scenario: 'timeout_once' }),
});
if (!created.ok) throw new Error(`提交失败：${created.status} ${await created.text()}`);
const { job } = await created.json();
// endregion submit

// region follow
const stream = await fetch(`${base}/v1/jobs/${job.jobId}/events`);
if (!stream.body) throw new Error('没有收到事件流');
let buffer = '';
for await (const text of stream.body.pipeThrough(new TextDecoderStream())) {
  buffer += text;
  const blocks = buffer.split('\n\n');
  buffer = blocks.pop() ?? '';
  for (const block of blocks) {
    const data = block.split('\n').find((line) => line.startsWith('data: '));
    if (!data) continue;
    const event = JSON.parse(data.slice(6));
    console.log(`${event.seq}  ${event.status.padEnd(10)} ${event.message}`);
  }
}
console.log('事件流结束');
// endregion follow
