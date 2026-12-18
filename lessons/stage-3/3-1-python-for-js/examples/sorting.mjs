// 和 sorting.py 对照。运行：node examples/sorting.mjs

// region all
const counts = { search: 1, 2024: 1, fetch: 1, 7: 1 };
console.log('对象的键：', Object.keys(counts));
const tools = ['search', 'fetch', 'calc'];
console.log('tools.sort() 返回：', tools.sort());
// endregion all

// region names
const names = ['fetch', 'code', 'Fetch'];
console.log(
  '按英语排序规则：',
  [...names].sort((a, b) => a.localeCompare(b, 'en')),
);
console.log(
  '逐字符比较：',
  [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
);
// endregion names
