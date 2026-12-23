import { QueryClient, QueryObserver, focusManager } from '@tanstack/react-query';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let requests = 0;

// #region setup
// 没有 window 时库按服务端处理：gcTime 默认 Infinity，读取不重试。这里都写明
const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 200, gcTime: 300, retry: false } },
});
client.mount();

const options = {
  queryKey: ['detail', '01'],
  queryFn: async () => {
    const number = ++requests;
    await wait(50);
    return `第 ${number} 次请求的数据`;
  },
};
/** 相当于一个组件挂载；返回的函数相当于卸载 */
const mount = () => new QueryObserver(client, options).subscribe(() => {});
// #endregion setup

const print = (label: string) => {
  const state = client.getQueryState<string>(options.queryKey);
  const fetching = state?.fetchStatus === 'fetching' ? '正在请求' : '空闲';
  console.log(`${label}｜${state?.data ?? '没有数据'}｜${fetching}｜共 ${requests} 次`);
};

// #region demonstration
const leave = [mount(), mount()];
print('两个组件同时挂载');
await wait(80);
leave.push(mount());
print('没过期，再挂载一个');
focusManager.setFocused(false);
focusManager.setFocused(true);
await wait(0);
print('没过期，窗口重新获得焦点');
await wait(200);
focusManager.setFocused(false);
focusManager.setFocused(true);
await wait(0);
print('过期后，窗口重新获得焦点');
await wait(80);
void client.invalidateQueries({ queryKey: ['detail'] });
print('主动失效');
await wait(80);
leave.forEach((unsubscribe) => unsubscribe());
await wait(100);
print('全部卸载 100 ms');
await wait(300);
print('全部卸载 400 ms');
// #endregion demonstration
client.unmount();
