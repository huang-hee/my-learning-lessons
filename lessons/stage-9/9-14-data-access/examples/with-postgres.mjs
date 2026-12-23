// 用法：node with-postgres.mjs <命令> [参数…]。起一个临时的数据库，把地址放进环境变量，再运行这条命令。
import { run, startPostgres } from './postgres.mjs';

const [command, ...args] = process.argv.slice(2);
if (command === undefined) {
  console.error('用法：node with-postgres.mjs <命令> [参数…]，如 node with-postgres.mjs mvn test');
  process.exit(2);
}
const postgres = await startPostgres();
process.once('SIGINT', () => {});
const code = await run(command, args, { env: { ...process.env, ...postgres.env } });
await postgres.stop();
process.exit(code);
