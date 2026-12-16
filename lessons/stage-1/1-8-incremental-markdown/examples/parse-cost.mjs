// 流式输出时整段重新解析要花多少：同一篇回复每次多 3 个字，对比整段解析和只解析尾部的工作量。
// 在课程目录 lessons/stage-1/1-8-incremental-markdown 下运行：node examples/parse-cost.mjs

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { closeOpenSyntax } from '../solution/src/closeOpenSyntax.ts';
import { DEMO_DOCUMENT } from '../solution/src/demo-document.ts';
import { splitBlocks } from '../solution/src/splitBlocks.ts';

const plugins = [remarkGfm];
const render = (text) =>
  renderToStaticMarkup(createElement(Markdown, { remarkPlugins: plugins }, text));

// region measure
function measure(document, renderPrefix) {
  let parsedChars = 0;
  const started = performance.now();
  for (let end = 3; end < document.length + 3; end += 3) {
    for (const text of renderPrefix(document.slice(0, end))) {
      render(text);
      parsedChars += text.length;
    }
  }
  return { parsedChars, ms: performance.now() - started };
}

// 整段：每次把收到的全部文字交给 react-markdown
const whole = (prefix) => [prefix];

// 增量：已完成的块只在第一次出现时解析，尾部每次都解析
function incremental() {
  let rendered = 0;
  return (prefix) => {
    const { blocks, tail } = splitBlocks(prefix);
    const fresh = blocks.slice(rendered);
    rendered = blocks.length;
    return [...fresh, closeOpenSyntax(tail)];
  };
}
// endregion measure

for (const repeat of [1, 5]) {
  const document = Array.from({ length: repeat }, () => DEMO_DOCUMENT).join('\n\n');
  const a = measure(document, whole);
  const b = measure(document, incremental());
  console.log(
    `文档 ${document.length} 字，每次多 3 个字，共 ${Math.ceil(document.length / 3)} 次：`,
  );
  console.log(`   整段解析：累计解析 ${a.parsedChars} 字，耗时 ${a.ms.toFixed(0)} 毫秒`);
  console.log(`   只解析尾部：累计解析 ${b.parsedChars} 字，耗时 ${b.ms.toFixed(0)} 毫秒`);
}
