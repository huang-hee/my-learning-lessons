// region types
export interface SplitResult {
  /** 已经写完的块：后面再来多少文字，它们的内容都不会变 */
  blocks: string[];
  /** 还在生成的尾部：下一片文字可能改变它的含义 */
  tail: string;
}
// endregion types

/** 把文字切成「已完成的块」和「尾部」。起始版本不切，全部当作尾部；第 1 步实现它。 */
export function splitBlocks(text: string): SplitResult {
  return { blocks: [], tail: text };
}
