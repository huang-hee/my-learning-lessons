// 来自 1.12 的参考答案，原样带过来。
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

// region create
export function createHeights(count: number, estimate: number): Heights {
  const sizes: number[] = Array.from({ length: count }, () => estimate);
  // offsets[i] 是第 i 项顶部的位置，也就是前 i 项高度之和（前缀和）。
  // 只有 offsets[0..valid] 是对的：改了第 i 项的高度，i 后面的位置都要重算，等用到时再算
  const offsets: number[] = [0];
  let valid = 0;
  let sum = count * estimate;

  /** 把 offsets 算到第 index 项为止 */
  function ensure(index: number) {
    for (; valid < index; valid += 1) offsets[valid + 1] = offsets[valid]! + sizes[valid]!;
  }
  // endregion create

  // region update
  function setCount(next: number) {
    if (next > sizes.length) {
      for (let index = sizes.length; index < next; index += 1) sizes.push(estimate);
      sum += (next - count) * estimate;
    } else {
      for (let index = next; index < sizes.length; index += 1) sum -= sizes[index]!;
      sizes.length = next;
      valid = Math.min(valid, next);
    }
    count = next;
  }

  function set(index: number, height: number): number {
    const delta = height - sizes[index]!;
    if (delta === 0) return 0;
    sizes[index] = height;
    sum += delta;
    // 第 index 项自己的位置不受影响，从它下一项开始失效
    valid = Math.min(valid, index);
    return delta;
  }
  // endregion update

  // region search
  /** 二分查找：offsets 是递增的，找最后一个顶部不超过 offset 的项 */
  function indexAt(offset: number): number {
    if (count === 0 || offset <= 0) return 0;
    if (offset >= sum) return count - 1;
    // 只在已经算好的范围里找；目标在范围外时，往后补算到越过 offset 为止
    while (valid < count && offsets[valid]! <= offset) ensure(valid + 1);
    let low = 0;
    let high = valid - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (offsets[middle]! <= offset) low = middle;
      else high = middle - 1;
    }
    return low;
  }
  // endregion search

  // region api
  return {
    get count() {
      return count;
    },
    setCount,
    set,
    get: (index) => sizes[index]!,
    offsetOf(index) {
      ensure(index);
      return offsets[index]!;
    },
    total: () => sum,
    indexAt,
  };
}
// endregion api
