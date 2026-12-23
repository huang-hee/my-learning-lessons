// 同一份计算，放在当前进程和放在另一个进程，心跳各停了多久
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { pbkdf2Sync } from 'node:crypto';

// #region work
function work() {
  // 代替真实的重活：给几百个文件算摘要、解析一份大报表
  pbkdf2Sync('报表', '盐', 6_000_000, 32, 'sha256');
}
// #endregion work

if (process.argv[2] === 'child') {
  work();
  process.exit(0);
}

// #region compare
/** 每 20 毫秒跳一次，记下两次心跳之间最长隔了多久 */
async function longestPause(run) {
  let last = performance.now();
  let longest = 0;
  const beat = () => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  };
  const timer = setInterval(beat, 20);
  await run();
  await new Promise((resolve) => setTimeout(resolve, 30));
  clearInterval(timer);
  return Math.round(longest);
}

console.log('放在主进程里算，最长停顿', await longestPause(async () => work()), '毫秒');
console.log(
  '放到另一个进程算，最长停顿',
  await longestPause(() => once(fork(import.meta.filename, ['child']), 'exit')),
  '毫秒',
);
// #endregion compare
