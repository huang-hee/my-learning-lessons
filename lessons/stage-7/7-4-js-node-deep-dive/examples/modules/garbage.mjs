// 第 17 题的子进程：产生同样多的对象，区别只在留不留着
const keep = process.argv[2] === 'keep';
const kept = [];
for (let index = 0; index < 1_500_000; index += 1) {
  const event = { index, text: `事件 ${index}` };
  if (keep) kept.push(event);
}
console.log(`留下 ${kept.length} 个`);
