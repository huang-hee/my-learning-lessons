// 和 RemoveWhileIterating.java 对照：JavaScript 的遍历不检查修改
// region js
const runs = ['run1', 'done1', 'done2'];
for (const run of runs) {
  if (run.startsWith('done')) runs.splice(runs.indexOf(run), 1);
}
console.log('数组边遍历边 splice：', runs);

const status = new Map([
  ['r1', 'done'],
  ['r2', 'done'],
  ['r3', 'running'],
]);
for (const [id, value] of status) {
  if (value === 'done') status.delete(id);
}
console.log('Map 边遍历边 delete：', [...status.keys()]);
// endregion js
