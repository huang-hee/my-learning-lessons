/** 两个人改的是不同的块，合并没有冲突，合出来的草稿却是错的 */

// #region merge
interface Draft {
  conclusion: string;
  citation: string;
}
const base: Draft = { conclusion: '待核对', citation: 'travel/expense-policy/1' };
const mine: Draft = { ...base, conclusion: '按每晚 500 元判断，已超额' };
const theirs: Draft = { ...base, citation: 'travel/expense-policy/2' };

const merged: Draft = {
  conclusion: mine.conclusion === base.conclusion ? theirs.conclusion : mine.conclusion,
  citation: mine.citation === base.citation ? theirs.citation : mine.citation,
};
/** 结论依赖引用：引用换了，结论没跟着换，就要人再看一眼 */
const needsReview = merged.citation !== mine.citation && merged.conclusion === mine.conclusion;
// #endregion merge

console.log(`合并结果：${merged.conclusion}（出处 ${merged.citation}）`);
console.log('第 1 版写的是 500 元，第 2 版是 650 元');
console.log(`要不要人再看一眼：${needsReview ? '要，标成「引用已更新，请重新核对」' : '不用'}`);
