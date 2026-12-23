// 用法：node with-services.mjs <命令> [参数…]。起临时的数据库和 Redis，把地址放进环境变量，再运行这条命令。
import { run, startServices } from './services.mjs';

const [command, ...args] = process.argv.slice(2);
if (command === undefined) {
  console.error('用法：node with-services.mjs <命令> [参数…]，如 node with-services.mjs mvn test');
  process.exit(2);
}
const services = await startServices();
process.once('SIGINT', () => {});
const code = await run(command, args, { env: { ...process.env, ...services.env } });
await services.stop();
process.exit(code);
