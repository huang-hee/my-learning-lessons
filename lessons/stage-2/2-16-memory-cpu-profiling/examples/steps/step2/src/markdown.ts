// 把消息转成 HTML。转换不算便宜，所以 render.ts 把结果缓存起来。这个文件是现成的，练习里不用改。

let renders = 0;

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** 按句号分段，每段一个 <p>；数字加粗 */
export function markdownToHtml(text: string): string {
  renders += 1;
  return text
    .split('。')
    .filter((part) => part !== '')
    .map((part) => `<p>${escapeHtml(part).replace(/(\d+)/g, '<b>$1</b>')}。</p>`)
    .join('\n');
}

/** 进程启动以来真正转换了几次：判题用它算缓存命中率 */
export function renderCount(): number {
  return renders;
}
