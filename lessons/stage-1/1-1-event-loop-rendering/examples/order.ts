// 同步代码、微任务、定时器的先后，以及微任务为什么能把定时器（在浏览器里还有渲染）一直挡在外面。
// 在课程目录 lessons/stage-1/1-1-event-loop-rendering 下运行：node examples/order.ts

const log = (text: string) => console.log(`   ${text}`);

// region basic
console.log('① 同一段代码里排下一个定时器和一个 Promise 回调');
setTimeout(() => log('定时器回调'), 0);
void Promise.resolve().then(() => log('Promise 回调'));
log('同步代码执行完了');
// endregion basic

await new Promise((resolve) => setTimeout(resolve, 20));

// region starve
console.log('② 微任务里不停地排微任务，一个 0 毫秒的定时器要等多久');
const start = performance.now();
let rounds = 0;
setTimeout(() => {
  log(
    `定时器终于执行：等了 ${(performance.now() - start).toFixed(0)} 毫秒，期间微任务执行了 ${rounds} 次`,
  );
}, 0);
function again() {
  rounds += 1;
  // 每个微任务再排一个新的微任务，持续 100 毫秒
  if (performance.now() - start < 100) queueMicrotask(again);
}
queueMicrotask(again);
// endregion starve

await new Promise((resolve) => setTimeout(resolve, 150));

// region await-split
console.log('③ async 函数：await 之前同步执行，await 之后排进微任务队列');
async function save() {
  log('save：await 之前');
  await Promise.resolve();
  log('save：await 之后');
}
void save();
log('调用 save() 的下一行');
// endregion await-split
