// 来自 1.8 的参考答案，原样带过来。
// region open-fence
const FENCE = /^\s*(`{3,}|~{3,})/;

/** 尾部是不是停在一个没闭合的代码围栏里；是的话返回开头的围栏，如 ```。 */
function openFenceOf(lines: string[]): string | null {
  let open: string | null = null;
  lines.forEach((line, index) => {
    const complete = index < lines.length - 1;
    const marker = FENCE.exec(line)?.[1];
    if (open === null) {
      if (marker !== undefined) open = marker;
    } else if (complete && marker !== undefined && marker[0] === open[0]) {
      // 结束围栏：同一种字符、不比开头短、后面没有别的字
      if (marker.length >= open.length && line.trim() === marker) open = null;
    }
  });
  return open;
}

/** 补上结束围栏。最后一行如果是写到一半的结束围栏（如 ``），先去掉它，免得它显示成代码。 */
function closeFence(lines: string[], fence: string): string {
  const last = lines.at(-1)!.trim();
  const partialCloser = last !== '' && [...last].every((char) => char === fence[0]);
  const body = partialCloser || last === '' ? lines.slice(0, -1) : lines;
  return [...body, fence].join('\n');
}
// endregion open-fence

// region hold-back
/** 只有标记、还没有文字的半行：「-」「1.」「|」「``」「---」等，再来几个字它的含义可能完全不同 */
const MARKERS_ONLY = /^[\s\-*+=#>|:`~\d.)]+$/;
const isRow = (line: string) => /^\s*\|/.test(line);

/** 暂缓显示还看不出含义的内容：只有标记的最后半行、还没等到分隔行的表头。 */
function holdBack(lines: string[]): string[] {
  const kept = [...lines];
  if (MARKERS_ONLY.test(kept.at(-1)!)) kept[kept.length - 1] = '';

  // 最后一行有内容的是 | 开头、上一行不是：它是表头，下一行是分隔行才成为表格，在那之前先不显示
  const header = kept.at(-1) === '' ? kept.length - 2 : kept.length - 1;
  if (header >= 0 && isRow(kept[header]!) && (header === 0 || !isRow(kept[header - 1]!))) {
    return [...kept.slice(0, header), ''];
  }
  return kept;
}
// endregion hold-back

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
 * 把正在生成的尾部变成「现在就能正确显示」的 Markdown：补上没闭合的代码围栏、行内代码、加粗，
 * 没写完的链接只显示文字，暂缓显示还看不出含义的半行。只在生成过程中使用，生成结束后按原文渲染。
 */
export function closeOpenSyntax(tail: string): string {
  const lines = tail.split('\n');
  const fence = openFenceOf(lines);
  if (fence !== null) return closeFence(lines, fence);

  const kept = holdBack(lines);
  kept[kept.length - 1] = closeInline(kept.at(-1)!);
  return kept.join('\n');
}
// endregion close
