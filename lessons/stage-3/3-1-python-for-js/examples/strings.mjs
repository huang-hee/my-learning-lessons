// 和 strings.py 对照。运行：node examples/strings.mjs

// region length
const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });
for (const text of ['abc', '你好', '😀', '👍🏽', '👨‍👩‍👧']) {
  const graphemes = [...segmenter.segment(text)].length;
  console.log(
    `${text}  length = ${text.length}  [...text].length = ${[...text].length}  字素 = ${graphemes}`,
  );
}
// endregion length
