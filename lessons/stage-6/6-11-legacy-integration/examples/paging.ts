/** 翻页途中新增或删除一行，两种翻页方式各得到什么。node examples/paging.ts */

// #region pages
const SIZE = 3;
/** 按页码：跳过前面几页，再取一页 */
const byPage = (ids: number[], page: number) => ids.slice((page - 1) * SIZE, page * SIZE);
/** 按游标：取排在上一页最后一条后面的 */
const byCursor = (ids: number[], after = Infinity) => ids.filter((id) => id < after).slice(0, SIZE);
// #endregion pages

// #region run
function run(label: string, change: (ids: number[]) => number[]) {
  const before = [9, 8, 7, 6, 5, 4, 3, 2, 1];
  const after = change(before);
  const pages = [
    ...byPage(before, 1),
    ...byPage(after, 2),
    ...byPage(after, 3),
    ...byPage(after, 4),
  ];
  const cursor = byCursor(before);
  for (;;) {
    const next = byCursor(after, cursor.at(-1));
    if (next.length === 0) break;
    cursor.push(...next);
  }
  console.log(label);
  console.log('  按页码：', pages.join(' '));
  console.log('  按游标：', cursor.join(' '));
}

run('取完第 1 页，前面新增了 10', (ids) => [10, ...ids]);
run('取完第 1 页，8 被删掉', (ids) => ids.filter((id) => id !== 8));
// #endregion run
