import { createRequestCache, hashKey } from '../solution/src/request-cache.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let requests = 0;
const fetchTitle = async () => {
  const number = ++requests;
  await wait(50);
  return `第 ${number} 次请求的数据`;
};

const cache = createRequestCache({ staleTime: 200, keepTime: 300 });
const key = hashKey(['detail', '01']);
const print = (label: string) => {
  const state = cache.getState(key);
  const data = state.data as string | undefined;
  console.log(
    `${label}｜${data ?? '没有数据'}｜${state.fetching ? '正在请求' : '空闲'}｜共 ${requests} 次`,
  );
};

// #region demonstration
const leaveA = cache.subscribe(key, () => {});
const leaveB = cache.subscribe(key, () => {});
cache.ensure(key, fetchTitle);
cache.ensure(key, fetchTitle);
print('两处同时要用');
await wait(80);
cache.ensure(key, fetchTitle);
print('没过期，再用一次');
await wait(200);
cache.ensure(key, fetchTitle);
print('过期后再用');
await wait(80);
print('后台请求回来');
cache.invalidate(['detail']);
print('主动失效');
await wait(80);
leaveA();
leaveB();
await wait(400);
print('没人使用超过保留时间');
// #endregion demonstration
