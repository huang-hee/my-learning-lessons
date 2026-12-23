import { findActiveNodes } from '../../solution/src/platform/markdown-check.ts';
import { compose, toMarkdown } from '../../solution/src/ui/composer/markdown.ts';
import { htmlToPieces } from '../../solution/src/ui/composer/rich-text.ts';
import type { Piece } from '../../solution/src/ui/composer/types.ts';

const flags = globalThis as { ran?: string[] };

const page = (name: string) => `<h2 onclick="ran.push('点击')">住宿标准</h2>
<p>看<a href="javascript:ran.push('链接')">这里</a>或<a href="https://example.com/policy">制度</a></p>
<img src="/${name}.png" onerror="ran.push('图片出错')"><script>ran.push('脚本')</script>
<ul><li>杭州</li><li>广州，<a href="https://ok.example/">点我](javascript:alert(1)) [</a></li></ul>`;

const requested = (name: string) =>
  performance.getEntriesByType('resource').some((entry) => entry.name.includes(name));

export async function run(): Promise<string[]> {
  const lines: string[] = [];
  const report = async (way: string, name: string, links: number) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    lines.push(
      `${way}\t请求图片 ${requested(name) ? '是' : '否'}\t执行了 ${flags.ran!.join('、') || '没有'}\tjavascript: 链接 ${links} 个`,
    );
  };
  // #region compare
  flags.ran = [];
  const box = document.createElement('div');
  box.innerHTML = page('inner'); // 还没有插进页面
  await report('innerHTML', 'inner', box.querySelectorAll('[href^="javascript:"]').length);

  flags.ran = [];
  const parsed = new DOMParser().parseFromString(page('parser'), 'text/html');
  await report('DOMParser', 'parser', parsed.querySelectorAll('[href^="javascript:"]').length);
  // #endregion compare
  const picture: Piece = { kind: 'link', text: 'x', href: 'https://evil.example/p.png' };
  /** 显示时会有哪些能点、能加载的东西 */
  const show = (name: string, markdown: string) => {
    const active = findActiveNodes(markdown).map(({ type, url }) => `${type} ${url ?? ''}`.trim());
    return `${name}\t${active.join('、') || '只有文字和排版'}\t${markdown.replaceAll('\n', '⏎')}`;
  };
  // #region seam
  const pasted = toMarkdown([picture]);
  const seams = [
    show('只看粘贴的片段', pasted),
    show('接在打好的字后面', '看这里!' + pasted),
    show('整条一起写', toMarkdown([{ text: '看这里!' }, picture])),
  ];
  // #endregion seam
  return [
    ...lines,
    '白名单转换的结果：',
    toMarkdown(htmlToPieces(page('convert'), '')),
    '',
    ...seams,
    show('漏了转义', '[官网](https://evil.example/login)'),
    show('正常写出', compose([{ text: '[官网](https://evil.example/login)' }]).text),
  ];
}
