// region types
/** 每一项的高度和位置。没测量过的项按估计高度算 */
export interface Heights {
  /** 一共多少项 */
  readonly count: number;
  /** 改变项数：新消息追加在末尾，按估计高度计入 */
  setCount(count: number): void;
  /** 记下第 index 项测量到的高度，返回比原来多了多少（没变时为 0） */
  set(index: number, height: number): number;
  /** 第 index 项的高度 */
  get(index: number): number;
  /** 第 index 项顶部到列表顶部的距离；index 等于 count 时是列表的总高度 */
  offsetOf(index: number): number;
  /** 所有项加起来的高度 */
  total(): number;
  /** 距列表顶部 offset 像素的位置落在哪一项；超出范围时取第一项或最后一项 */
  indexAt(offset: number): number;
}
// endregion types

// region starter
// 起始版本：每次都从第一项开始逐条累加。结果是对的，但一次查询要走一遍所有项。
// 按课文「动手写」第 1 步改成前缀和加二分查找
export function createHeights(count: number, estimate: number): Heights {
  const sizes: number[] = Array.from({ length: count }, () => estimate);

  function offsetOf(index: number): number {
    let offset = 0;
    for (let i = 0; i < index; i += 1) offset += sizes[i]!;
    return offset;
  }

  function indexAt(offset: number): number {
    let top = 0;
    for (let index = 0; index < sizes.length; index += 1) {
      top += sizes[index]!;
      if (top > offset) return index;
    }
    return Math.max(0, sizes.length - 1);
  }

  return {
    get count() {
      return sizes.length;
    },
    setCount(next) {
      while (sizes.length < next) sizes.push(estimate);
      sizes.length = next;
    },
    set(index, height) {
      const delta = height - sizes[index]!;
      sizes[index] = height;
      return delta;
    },
    get: (index) => sizes[index]!,
    offsetOf,
    total: () => offsetOf(sizes.length),
    indexAt,
  };
}
// endregion starter
