// 大文件分块送给页面：页面要一块，主进程才读一块；中途可以取消
import { open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MessageChannel } from 'node:worker_threads';
import { withScratch } from './scratch.mjs';

const CHUNK_BYTES = 64 * 1024;

// #region send
/** 主进程一侧。对方发 next 才读下一块，页面处理得慢时不会堆在内存里 */
async function sendFile(port, file) {
  const handle = await open(file);
  let reading = Promise.resolve();
  const finish = () => handle.close().then(() => console.log('  主进程：文件已关闭'));

  port.on('message', (message) => {
    reading = reading.then(async () => {
      if (message !== 'next') return port.close();
      const { bytesRead, buffer } = await handle.read(Buffer.alloc(CHUNK_BYTES), 0, CHUNK_BYTES);
      if (bytesRead === 0) port.postMessage({ done: true });
      else port.postMessage({ done: false, bytes: buffer.subarray(0, bytesRead) });
    });
  });
  // 取消、读完、页面刷新都会走到 close，只在这一处收尾
  port.on('close', () => void reading.then(finish));
}
// #endregion send

// #region receive
/** 页面一侧。limit 块之后取消 */
function receive(port, limit) {
  return new Promise((resolve) => {
    let chunks = 0;
    port.on('message', (message) => {
      if (message.done || ++chunks === limit) {
        port.close();
        resolve(chunks);
        return;
      }
      port.postMessage('next');
    });
    port.postMessage('next');
  });
}
// #endregion receive

await withScratch(async (directory) => {
  const file = join(directory, '报销流水.csv');
  await writeFile(file, Buffer.alloc(3 * 1024 * 1024, '7'));
  for (const [title, limit] of [
    ['读完整份', Infinity],
    ['第 3 块之后取消', 3],
  ]) {
    const { port1, port2 } = new MessageChannel();
    const closed = new Promise((resolve) => port1.on('close', resolve));
    await sendFile(port1, file);
    console.log(`${title}：页面收到 ${await receive(port2, limit)} 块`);
    await closed;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
});
