// region inline-code
/**
 * 找出这一行里没闭合的行内代码。返回它开始的位置（没有时为 -1），
 * 以及把已闭合的行内代码换成等长空格后的文字：代码里的 ** 和 [ 不算标记。
 */
function maskCode(line: string): { masked: string; openAt: number; ticks: string } {
  let masked = '';
  let openAt = -1;
  let ticks = '';
  let last = 0;
  for (const match of line.matchAll(/`+/g)) {
    if (openAt === -1) {
      masked += line.slice(last, match.index);
      openAt = match.index;
      ticks = match[0];
    } else if (match[0] === ticks) {
      masked += ' '.repeat(match.index + ticks.length - openAt);
      openAt = -1;
    }
    last = match.index + match[0].length;
  }
  if (openAt === -1) masked += line.slice(last);
  return { masked, openAt, ticks };
}
// endregion inline-code

// region inline
/** 补全最后一行的行内语法：行内代码、链接、加粗。 */
function closeInline(line: string): string {
  const { masked, openAt, ticks } = maskCode(line);
  let text = openAt === -1 ? line : line.slice(0, openAt);
  let code = openAt === -1 ? '' : line.slice(openAt);
  // 刚写出开头的反引号、后面还没有内容时先不显示它；有内容就补上结尾的反引号
  code = code === ticks ? '' : code && code + ticks;

  // 没写完的链接 [文字](地址 → 只显示文字，等地址写完再变成链接
  const link = /!?\[([^\]]*)(\](\([^)]*)?)?$/.exec(masked);
  if (link !== null) text = text.slice(0, link.index) + link[1]!;
  const outside = link === null ? masked : masked.slice(0, link.index);

  // 结尾单独一个 *，多半是 ** 的前一半：星号总数是奇数时先不显示它
  if (code === '' && /(^|[^*])\*$/.test(text) && (outside.match(/\*/g) ?? []).length % 2 === 1) {
    text = text.slice(0, -1);
  }
  // ** 的个数是奇数，说明有一个加粗还没闭合
  if ((outside.match(/\*\*/g) ?? []).length % 2 === 0) return text + code;
  // 开头的 ** 后面还没有字：先不显示它
  if (code === '' && /\*\*\s*$/.test(text)) return text.replace(/\*\*\s*$/, '');
  if (code !== '') return `${text}${code}**`;
  // 结尾的空格放到 ** 后面，否则「**重点 **」不算加粗
  const trailing = /\s*$/.exec(text)![0];
  return `${text.slice(0, text.length - trailing.length)}**${trailing}`;
}
// endregion inline

// region close
/**
 * 把正在生成的尾部变成「现在就能正确显示」的 Markdown。
 * 这一步只补全最后一行的行内语法；代码围栏和暂缓显示在第 3 步加上。
 */
export function closeOpenSyntax(tail: string): string {
  const lines = tail.split('\n');
  lines[lines.length - 1] = closeInline(lines.at(-1)!);
  return lines.join('\n');
}
// endregion close
