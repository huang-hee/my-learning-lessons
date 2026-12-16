// 服务端流式渲染：外壳和占位先到，Suspense 里的内容晚到，靠流里的内联脚本替换占位。
// 在课程目录 lessons/remedial/r-6-suspense-concurrent 下运行：node examples/ssr-stream.mjs

import { createElement as h, Suspense, use } from 'react';
import { renderToReadableStream } from 'react-dom/server';

// region page
// 模拟一个 400 毫秒才回来的数据源；Promise 在渲染之前建好，渲染里只读它
const suggestions = new Promise((resolve) =>
  setTimeout(() => resolve(['react 渲染', 'react 并发']), 400),
);

function Suggestions() {
  const items = use(suggestions);
  return h('ul', null, ...items.map((item) => h('li', { key: item }, item)));
}

function Page() {
  return h(
    'main',
    null,
    h('h1', null, '搜索建议'),
    h(Suspense, { fallback: h('p', null, '正在加载建议') }, h(Suggestions)),
  );
}
// endregion page

// region read
const started = Date.now();
const stream = await renderToReadableStream(h(Page));
const decoder = new TextDecoder();
for await (const chunk of stream) {
  const html = decoder.decode(chunk, { stream: true });
  // 太长的片段只留开头和结尾
  const excerpt = html.length > 120 ? `${html.slice(0, 80)} …… ${html.slice(-40)}` : html;
  console.log(`${String(Date.now() - started).padStart(4)} 毫秒  ${excerpt}`);
}
// endregion read
