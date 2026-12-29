// 停止以后旧答复才回来。知识库不理会取消信号，两种写法各跑一遍。
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// #region late
type Task = { id: string; cancel: AbortController; answer: string };

async function ask(task: Task, answer: string, ms: number, current: () => Task, checked: boolean) {
  await wait(ms);
  // 少了这一行，写进去的就是「当前任务」，不管答复是谁的
  if (checked && (current() !== task || task.cancel.signal.aborted)) return;
  current().answer = answer;
}

for (const checked of [false, true]) {
  let now: Task = { id: '第一次', cancel: new AbortController(), answer: '' };
  const first = ask(now, '住宿 500 元（旧问题的答复）', 30, () => now, checked);
  now.cancel.abort();
  now = { id: '第二次', cancel: new AbortController(), answer: '' };
  const second = ask(now, '高铁二等座', 10, () => now, checked);
  await Promise.all([first, second]);
  console.log(`${checked ? '核对任务' : '不核对  '}：${now.id}提问显示「${now.answer}」`);
}
// #endregion late

export {};
