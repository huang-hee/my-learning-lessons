// 在哪里切块：每个空行都切，和用 splitBlocks 切，分块渲染后拼起来的 HTML 有什么不同。
// 在课程目录 lessons/stage-1/1-8-incremental-markdown 下运行：node examples/where-to-split.mjs

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { splitBlocks } from '../solution/src/splitBlocks.ts';

const plugins = [remarkGfm];
function html(text) {
  return renderToStaticMarkup(createElement(Markdown, { remarkPlugins: plugins }, text))
    .replace(/>\n/g, '>')
    .replace(/\n</g, '<')
    .replaceAll('\n', '⏎');
}

// region naive
/** 每个空行都切 */
const splitAtEveryBlankLine = (text) => text.split(/\n\s*\n/);
// endregion naive

function compare(title, text) {
  const { blocks, tail } = splitBlocks(text);
  console.log(title);
  console.log(`   整篇一次解析：${html(text)}`);
  console.log(`   每个空行都切：${splitAtEveryBlankLine(text).map(html).join('')}`);
  console.log(`   splitBlocks： ${[...blocks, tail].map(html).join('')}`);
  console.log(
    `                 切成 ${blocks.length + 1} 块：${JSON.stringify([...blocks, tail])}`,
  );
}

compare('① 代码块里有空行', '```js\nconst a = 1;\n\nconsole.log(a);\n```\n\n完成。');
compare('② 列表项之间有空行', '1. 安装依赖\n\n2. 启动服务\n\n完成。');
compare('③ 列表项下面缩进的续行', '- 第一步\n\n  先确认版本。\n\n完成。');
