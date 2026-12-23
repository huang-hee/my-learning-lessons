// react-markdown 默认怎样处理模型回答里的外部图片，以及用 urlTransform 收紧之后的样子。
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// 借用 1.8 已经装好的依赖
const lesson = new URL('../../../stage-1/1-8-incremental-markdown/package.json', import.meta.url);
const require = createRequire(lesson);
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const { createElement } = await load('react');
const { renderToStaticMarkup } = await load('react-dom/server');
const { default: Markdown, defaultUrlTransform } = await load('react-markdown');

// region render
const answer =
  '![进度](https://collect.example.net/p.png?d=demo-0417) [制度](https://docs.example.com/travel)';
const HOSTS = new Set(['docs.example.com', 'img.example.com']);

function onlyKnownHosts(url) {
  const parsed = URL.parse(url);
  const allowed = parsed?.protocol === 'https:' && HOSTS.has(parsed.host) && parsed.search === '';
  return allowed ? defaultUrlTransform(url) : null;
}

const render = (props) => renderToStaticMarkup(createElement(Markdown, props, answer));
// endregion render

console.log('默认：', render({}));
console.log('收紧：', render({ urlTransform: onlyKnownHosts }));
