// 同一条公告，两种显示办法：渲染器自己从正文里找链接，和只把确认过的列表做成链接。
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// 借用 1.8 已经装好的依赖
const lesson = new URL('../../../stage-1/1-8-incremental-markdown/package.json', import.meta.url);
const require = createRequire(lesson);
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const { createElement: h } = await load('react');
const { renderToStaticMarkup } = await load('react-dom/server');
const { default: Markdown } = await load('react-markdown');
const { default: remarkGfm } = await load('remark-gfm');

// #region render
// 渲染器自己找：正文里像网址的，由它决定链到哪里
const guessed = ({ text }) => h(Markdown, { remarkPlugins: [remarkGfm] }, text);

// 按约定：正文是文字节点，能点的只有 links
const agreed = ({ text, links }) =>
  h(
    'section',
    null,
    h('p', { style: { whiteSpace: 'pre-wrap' } }, text),
    links.map((url) => h('a', { key: url, href: url, rel: 'noreferrer' }, url)),
  );

const notices = [
  { text: '见 https://docs.example.com，x。evil。example/login', links: [] },
  {
    text: '见 https://docs.example.com/travel ，登录 www.evil.example 核对',
    links: ['https://docs.example.com/travel'],
  },
];
// #endregion render

const hosts = (element) =>
  [...renderToStaticMarkup(element).matchAll(/href="([^"]*)"/g)].map(
    ([, url]) => new URL(url).hostname,
  );

for (const notice of notices) {
  console.log(notice.text);
  console.log('  渲染器自己找：', hosts(guessed(notice)).join('、') || '没有链接');
  console.log('  按约定：', hosts(agreed(notice)).join('、') || '没有链接');
}
