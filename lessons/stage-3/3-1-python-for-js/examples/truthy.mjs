// JS 里哪些值是假值；?? 只在 null、undefined 时换成默认值。运行：node examples/truthy.mjs

// region table
const values = {
  0: 0,
  "''": '',
  "'0'": '0',
  "' '": ' ',
  '[]': [],
  '{}': {},
  null: null,
  undefined: undefined,
  false: false,
  NaN: NaN,
};
for (const [label, value] of Object.entries(values))
  console.log(`${label.padStart(9)} → ${Boolean(value)}`);
// endregion table

// region or
const content = '';
console.log("content || '（没有消息）' →", JSON.stringify(content || '（没有消息）'));
console.log("content ?? '（没有消息）' →", JSON.stringify(content ?? '（没有消息）'));
// endregion or
