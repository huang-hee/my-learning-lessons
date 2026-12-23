import { createSessionApi } from '../solution/src/session-api.ts';
import { createSessionCache } from '../solution/src/session-cache.ts';

const api = createSessionApi();
const cache = createSessionCache(api, 'reviewer');

function print(label: string) {
  const badges = cache
    .getView()
    .rows.map((row) => `${row.id} ${row.archived ? '已归档' : '进行中'}`);
  console.log(`${label}｜${badges.join('，')}`);
}

// #region demonstration
await cache.refresh();
print('初始');
api.modes.read = 'slow';
const oldRead = cache.refresh();
api.modes.write = 'fail';
const failed = cache.setArchived('01', true);
api.modes.write = 'normal';
const succeeded = cache.setArchived('02', true);
print('两行同时待确认');
await succeeded;
await failed;
print('第一行失败，第二行确认');
await oldRead;
print('旧读取返回');
// #endregion demonstration
