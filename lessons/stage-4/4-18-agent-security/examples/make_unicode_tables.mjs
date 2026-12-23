// 按 Unicode 属性生成 unicode_tables.py。Python 标准库查不到这两个属性，Node 的正则可以。
// 在课程目录运行：node examples/make_unicode_tables.mjs，把输出存成 unicode_tables.py

// #region tables
const TABLES = [
  ['IGNORABLE', '默认不显示的字符', /\p{Default_Ignorable_Code_Point}/u],
  ['EMOJI', '表情，不含数字、# 和 *', /[\p{Emoji}--\p{ASCII}]/v],
];

function rangesOf(pattern) {
  const ranges = [];
  for (let code = 0; code <= 0x10ffff; code += 1) {
    if (!pattern.test(String.fromCodePoint(code))) continue;
    const last = ranges.at(-1);
    if (last?.[1] === code - 1) last[1] = code;
    else ranges.push([code, code]);
  }
  return ranges;
}
// #endregion tables

const hex = (code) => `0x${code.toString(16).toUpperCase().padStart(4, '0')}`;
const lines = [
  '"""两张字符表，由 examples/make_unicode_tables.mjs 按 Unicode 属性生成，不要手改。"""',
  '',
  '',
  'def expand(*ranges: tuple[int, int]) -> frozenset[str]:',
  '    return frozenset(chr(code) for first, last in ranges for code in range(first, last + 1))',
];
for (const [name, note, pattern] of TABLES) {
  lines.push('', '', `# ${note}`, `${name} = expand(`);
  for (const [first, last] of rangesOf(pattern)) lines.push(`    (${hex(first)}, ${hex(last)}),`);
  lines.push(')');
}
console.log(lines.join('\n'));
