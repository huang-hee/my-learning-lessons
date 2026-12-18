import { createSessionApi } from '../solution/src/session-api.ts';
import { createSessionCache, getVisibleRows } from '../solution/src/session-cache.ts';

const cache = createSessionCache(createSessionApi(), 'reviewer');

function print(label: string) {
  const rows = getVisibleRows(cache.getSnapshot());
  const badges = rows.map((row) => `${row.id} ${row.archived ? '已归档' : '进行中'}`);
  console.log(`${label}｜${badges.join('，')}`);
}

// #region demonstration
await cache.refresh('normal');
print('初始');
const oldRead = cache.refresh('slow');
const failed = cache.setArchived('01', true, 'fail');
const succeeded = cache.setArchived('02', true, 'normal');
print('两行同时待确认');
await succeeded;
await failed;
print('第一行失败，第二行确认');
await oldRead;
print('旧读取返回');
// #endregion demonstration
