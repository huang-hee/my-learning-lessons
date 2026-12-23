// 和 traps.py 对照。运行：node examples/traps.mjs

// region all
const roles = ['user', 'assistant'];
console.log("'user' in roles：", 'user' in roles, '  0 in roles：', 0 in roles);
console.log('roles[2]：', roles[2], '  roles.at(-1)：', roles.at(-1));
console.log("'共 ' + 3：", '共 ' + 3, "  '3' == 3：", '3' == 3);
console.log(
  'Map 的键 1 和 true：',
  new Map([
    [1, 'a'],
    [true, 'b'],
  ]).size,
  '个',
);

const sessions = new Map([
  ['a', 0],
  ['b', 5],
]);
for (const [key, idle] of sessions) {
  if (idle === 0) sessions.delete(key);
}
console.log('边遍历边删 Map 的键：', [...sessions.keys()]);
// endregion all
