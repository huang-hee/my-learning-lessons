// 模型输出里的 HTML 和 javascript: 链接：react-markdown 默认怎么处理，改了 urlTransform 会怎样。
// 在课程目录 lessons/stage-1/1-8-incremental-markdown 下运行：node examples/unsafe-html.mjs

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';

const text = [
  '<img src="x" onerror="alert(1)">',
  '',
  '[点我](javascript:alert(2))',
  '',
  '[官方文档](https://react.dev/)',
].join('\n');

// region render
const render = (options) =>
  renderToStaticMarkup(createElement(Markdown, options, text)).replaceAll('\n', '');

console.log('① 默认设置');
console.log(`   ${render({})}`);

console.log('② urlTransform 原样返回地址');
console.log(`   ${render({ urlTransform: (url) => url })}`);
// endregion render
