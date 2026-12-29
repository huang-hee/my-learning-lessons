// 第 7 题的子进程：同一个没人处理的错误，三种写法各自怎样结束
const [mode] = process.argv.slice(2);
if (mode === '记下来继续') process.on('unhandledRejection', (error) => console.log(error.message));
if (mode === '记下来退出') {
  process.on('uncaughtExceptionMonitor', (error) => console.log(error.message));
}
setTimeout(() => console.log('50 毫秒后还活着'), 50);
void Promise.reject(new Error('审计写入失败'));
