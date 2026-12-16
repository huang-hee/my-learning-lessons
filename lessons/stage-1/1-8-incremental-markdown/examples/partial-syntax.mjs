// 半截的 Markdown 会被渲染成什么：把文字在不同位置截断，交给 react-markdown 渲染，打印 HTML。
// 在课程目录 lessons/stage-1/1-8-incremental-markdown 下运行：node examples/partial-syntax.mjs

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { closeOpenSyntax } from '../solution/src/closeOpenSyntax.ts';

// region render
const plugins = [remarkGfm];
/** 渲染成 HTML：去掉标签之间的换行，文字里的换行写成 ⏎ */
function html(text) {
  return renderToStaticMarkup(createElement(Markdown, { remarkPlugins: plugins }, text))
    .replace(/>\n/g, '>')
    .replace(/\n</g, '<')
    .replaceAll('\n', '⏎');
}
const quote = (text) => JSON.stringify(text);
// endregion render

const INLINE = ['运行 `pnpm', '先读**判题', '详见[文档](https://re'];
const BLOCK = ['步骤：\n-', '1. 安装\n2', '| 命令 | 作用 |\n| --', '```py\nx ** 2\n``'];

console.log('① 行内语法写到一半');
for (const text of INLINE) console.log(`   ${quote(text)} → ${html(text)}`);

console.log('② 块级语法写到一半');
for (const text of BLOCK) console.log(`   ${quote(text)} → ${html(text)}`);

// region closed
console.log('③ 先交给 closeOpenSyntax，再渲染');
for (const text of [...INLINE, ...BLOCK]) {
  const closed = closeOpenSyntax(text);
  console.log(`   ${quote(text)} → ${quote(closed)} → ${html(closed) || '（不显示）'}`);
}
// endregion closed
