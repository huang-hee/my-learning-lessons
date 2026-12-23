// 在练习目录里运行自己的测试：起一个临时的数据库，执行 mvn test，用完删掉。后面的参数原样交给 mvn。
import { run, startPostgres } from './postgres.mjs';

const postgres = await startPostgres();
process.once('SIGINT', () => {});
const code = await run('mvn', ['-B', '-q', '-ntp', 'test', ...process.argv.slice(2)], {
  env: { ...process.env, ...postgres.env },
});
await postgres.stop();
process.exit(code);
