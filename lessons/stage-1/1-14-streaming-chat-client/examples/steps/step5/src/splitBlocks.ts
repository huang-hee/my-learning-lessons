// 来自 1.8 的参考答案，原样带过来。
// region types
export interface SplitResult {
  /** 已经写完的块：后面再来多少文字，它们的内容都不会变 */
  blocks: string[];
  /** 还在生成的尾部：下一片文字可能改变它的含义 */
  tail: string;
}
// endregion types

// region fence
/** 代码围栏：行首（可以有缩进）三个以上的 ` 或 ~ */
const FENCE = /^\s*(`{3,}|~{3,})/;

interface Fence {
  char: string;
  length: number;
}

function openingFence(line: string): Fence | null {
  const marker = FENCE.exec(line)?.[1];
  if (marker === undefined) return null;
  // 反引号围栏的语言标记里不能再有反引号，否则这一行是行内代码，不是围栏
  if (marker[0] === '`' && line.slice(line.indexOf(marker) + marker.length).includes('`')) {
    return null;
  }
  return { char: marker[0]!, length: marker.length };
}

function closesFence(line: string, fence: Fence): boolean {
  const trimmed = line.trim();
  return trimmed.length >= fence.length && [...trimmed].every((char) => char === fence.char);
}
// endregion fence

// region new-block
/**
 * 空行后面的这一行能不能确定开始了一个新块。
 * 'wait'：字还不够，等下一片；'no'：可能接着上一块（缩进、列表项）；'yes'：可以切。
 */
function startsNewBlock(line: string, complete: boolean): 'yes' | 'no' | 'wait' {
  // 缩进的行可能是上一个列表项的续行，也可能是缩进代码块
  if (/^\s/.test(line)) return 'no';
  // 列表项：空行隔开的列表项属于同一个列表，切开会变成两个列表
  if (/^([-*+]|\d{1,9}[.)])(\s|$)/.test(line)) return 'no';
  // 「-」「12」「3.」这样的半行，再来一个字才知道是不是列表项
  if (!complete && /^([-*+]|\d{1,9}[.)]?)$/.test(line)) return 'wait';
  return 'yes';
}
// endregion new-block

// region split
/**
 * 把文字切成「已完成的块」和「尾部」。只在代码围栏外的空行处切，
 * 而且要等到空行后面那一行开了头、确定它开始了新块才切。拿不准的地方一律不切。
 */
export function splitBlocks(text: string): SplitResult {
  const lines = text.split('\n');
  const blocks: string[] = [];
  let start = 0; // 当前块从第几行开始
  let fence: Fence | null = null;
  let afterBlank = false;

  lines.forEach((line, index) => {
    // 最后一行后面没有换行，可能还没写完
    const complete = index < lines.length - 1;
    if (fence !== null) {
      if (complete && closesFence(line, fence)) fence = null;
      return;
    }
    if (line.trim() === '') {
      if (complete) afterBlank = true;
      return;
    }
    if (afterBlank && startsNewBlock(line, complete) === 'yes') {
      const block = lines.slice(start, index).join('\n').trimEnd();
      if (block !== '') blocks.push(block);
      start = index;
    }
    afterBlank = false;
    fence = openingFence(line);
  });

  return { blocks, tail: lines.slice(start).join('\n') };
}
// endregion split
