// region code
const text = '🚆\n高铁只可报销二等座。';
console.log('JS 直接用 Python 的 2', JSON.stringify(text.slice(2)));
console.log('JS 转成码点数组后', JSON.stringify([...text].slice(2).join('')));
// endregion code
