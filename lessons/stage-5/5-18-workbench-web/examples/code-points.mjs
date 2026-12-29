// 服务端按码点数位置，JavaScript 的字符串下标按 UTF-16 码元数。

// #region code-points
const markdown = '差旅与报销 🧳\n住宿每晚最高报销 650 元。';
const citation = { start: 8, end: 23, quote: '住宿每晚最高报销 650 元。' };

const wrong = markdown.slice(citation.start, citation.end);
const right = Array.from(markdown).slice(citation.start, citation.end).join('');
for (const [name, text] of Object.entries({ slice: wrong, 码点: right })) {
  console.log(name, JSON.stringify(text), text === citation.quote);
}
// #endregion code-points
