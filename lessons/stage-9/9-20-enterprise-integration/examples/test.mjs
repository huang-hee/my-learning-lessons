// 在练习目录里运行自己的测试：起一个临时的数据库，执行 mvn test，用完删掉。后面的参数原样交给 mvn。
import { run, startDatabase } from './stack.mjs';

let database;
try {
  database = await startDatabase();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const code = await run('mvn', ['-B', '-q', '-ntp', 'test', ...process.argv.slice(2)], database.env);
await database.stop();
process.exit(code);
